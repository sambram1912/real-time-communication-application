import { Router } from 'express';
import { z } from 'zod';
import { getClient, query } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { randomId } from '../utils/crypto.js';

export const roomsRouter = Router();

// All room endpoints require an authenticated user.
roomsRouter.use(requireAuth);

const createRoomSchema = z.object({
  name: z
    .string({ required_error: 'Room name is required' })
    .trim()
    .min(2, 'Room name must be at least 2 characters')
    .max(60, 'Room name must be at most 60 characters'),
});

/**
 * GET /api/rooms/ice-servers
 * Returns STUN (and later TURN) server configuration to authenticated clients.
 */
roomsRouter.get('/ice-servers', (req, res) => {
  const iceServers = [{ urls: env.stunUrls }];
  return res.json({ iceServers });
});

/**
 * GET /api/rooms
 * Lists rooms the authenticated user created or joined.
 */
roomsRouter.get('/', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT r.id, r.name, r.created_by, r.is_locked, r.created_at, rm.role
       FROM rooms r
       INNER JOIN room_members rm ON rm.room_id = r.id
       WHERE rm.user_id = $1
       ORDER BY r.created_at DESC`,
      [req.user.id]
    );

    return res.json({
      rooms: rows.map((r) => ({
        id: r.id,
        name: r.name,
        createdBy: r.created_by,
        isLocked: r.is_locked,
        role: r.role,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/rooms
 * Creates a room and adds the creator as its owner in a single transaction.
 */
roomsRouter.post('/', async (req, res, next) => {
  const parsed = createRoomSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues?.[0]?.message || 'Invalid room name',
    });
  }

  const { name } = parsed.data;
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24) || 'room';
  const roomId = `${slug}-${randomId(4).toLowerCase()}`;

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `INSERT INTO rooms (id, name, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, name, created_by, is_locked, created_at`,
      [roomId, name, req.user.id]
    );

    await client.query(
      `INSERT INTO room_members (room_id, user_id, role)
       VALUES ($1, $2, 'owner')`,
      [roomId, req.user.id]
    );

    await client.query('COMMIT');

    const r = rows[0];
    return res.status(201).json({
      room: {
        id: r.id,
        name: r.name,
        createdBy: r.created_by,
        isLocked: r.is_locked,
        role: 'owner',
        createdAt: r.created_at,
      },
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

/**
 * GET /api/rooms/:roomId
 * Returns room metadata; adds the authenticated user as a participant if the room is unlocked.
 */
roomsRouter.get('/:roomId', async (req, res, next) => {
  const { roomId } = req.params;

  try {
    const roomResult = await query(
      'SELECT id, name, created_by, is_locked, created_at FROM rooms WHERE id = $1 LIMIT 1',
      [roomId]
    );

    if (roomResult.rows.length === 0) {
      return res.status(404).json({ error: 'Room not found' });
    }

    const room = roomResult.rows[0];
    const memberResult = await query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2 LIMIT 1',
      [roomId, req.user.id]
    );

    let role = memberResult.rows[0]?.role;
    if (!role) {
      if (room.is_locked) {
        return res.status(403).json({ error: 'This room is locked' });
      }
      await query(
        `INSERT INTO room_members (room_id, user_id, role)
         VALUES ($1, $2, 'participant')
         ON CONFLICT (room_id, user_id) DO NOTHING`,
        [roomId, req.user.id]
      );
      role = 'participant';
    }

    return res.json({
      room: {
        id: room.id,
        name: room.name,
        createdBy: room.created_by,
        isLocked: room.is_locked,
        role,
        createdAt: room.created_at,
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * Helper to confirm room exists and user is authorized to read its history.
 */
async function assertRoomAccess(roomId, userId, res) {
  const roomResult = await query(
    'SELECT id, name, created_by, is_locked, created_at FROM rooms WHERE id = $1 LIMIT 1',
    [roomId]
  );

  if (roomResult.rows.length === 0) {
    res.status(404).json({ error: 'Room not found' });
    return false;
  }

  const room = roomResult.rows[0];
  if (room.is_locked) {
    const memberResult = await query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2 LIMIT 1',
      [roomId, userId]
    );
    if (memberResult.rows.length === 0) {
      res.status(403).json({ error: 'This room is locked' });
      return false;
    }
  }

  return true;
}

/**
 * GET /api/rooms/:roomId/messages
 * Returns stored chat history for the room (oldest first).
 */
roomsRouter.get('/:roomId/messages', async (req, res, next) => {
  const { roomId } = req.params;

  try {
    const allowed = await assertRoomAccess(roomId, req.user.id, res);
    if (!allowed) return;

    const { rows } = await query(
      `SELECT id, room_id, sender_id, sender_username, text, ciphertext, iv, created_at
       FROM messages
       WHERE room_id = $1
       ORDER BY created_at ASC
       LIMIT $2`,
      [roomId, 100]
    );

    return res.json({
      messages: rows.map((m) => ({
        id: m.id,
        roomId: m.room_id,
        sender: {
          id: m.sender_id,
          username: m.sender_username,
        },
        text: m.text ?? undefined,
        ciphertext: m.ciphertext ?? undefined,
        iv: m.iv ?? undefined,
        sentAt: m.created_at,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /api/rooms/:roomId/whiteboard
 * Returns persisted whiteboard strokes for the room.
 */
roomsRouter.get('/:roomId/whiteboard', async (req, res, next) => {
  const { roomId } = req.params;

  try {
    const allowed = await assertRoomAccess(roomId, req.user.id, res);
    if (!allowed) return;

    const { rows } = await query(
      `SELECT id, stroke_json
       FROM whiteboard_strokes
       WHERE room_id = $1
       ORDER BY id ASC
       LIMIT $2`,
      [roomId, 2000]
    );

    return res.json({
      strokes: rows.map((r) => r.stroke_json),
    });
  } catch (err) {
    return next(err);
  }
});
