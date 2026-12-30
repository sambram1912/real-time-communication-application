import fs from 'node:fs/promises';
import path from 'node:path';
import express, { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { randomId, sha256Hex } from '../utils/crypto.js';

export const filesRouter = Router();

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

// Require authentication for all file routes.
filesRouter.use(requireAuth);

// Larger JSON cap specifically for base64-encoded ciphertext uploads.
const fileBodyParser = express.json({
  limit: Math.ceil((env.maxFileSizeBytes * 4) / 3) + 64 * 1024,
});

const uploadSchema = z.object({
  originalName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(1).max(120).default('application/octet-stream'),
  ivBase64: z.string().trim().min(1).max(128),
  ciphertextBase64: z.string().trim().min(1),
});

function sanitizeFilename(name) {
  return name.replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 180) || 'file.bin';
}

function resolveSafeBlobPath(storageKey) {
  const safeKey = path.basename(storageKey);
  const full = path.resolve(UPLOADS_DIR, safeKey);
  if (!full.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return full;
}

async function assertRoomAccess(roomId, userId, res) {
  const { rows } = await query(
    'SELECT id, name, created_by, is_locked, created_at FROM rooms WHERE id = $1 LIMIT 1',
    [roomId]
  );
  if (rows.length === 0) {
    res.status(404).json({ error: 'Room not found' });
    return null;
  }
  const room = rows[0];
  if (room.is_locked) {
    const member = await query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2 LIMIT 1',
      [roomId, userId]
    );
    if (member.rows.length === 0) {
      res.status(403).json({ error: 'This room is locked' });
      return null;
    }
  }
  return room;
}

function formatFile(row) {
  return {
    id: row.id,
    roomId: row.room_id,
    sender: {
      id: row.sender_id,
      username: row.sender_username || undefined,
    },
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    ivBase64: row.iv_base64,
    sha256Ciphertext: row.sha256_ciphertext,
    createdAt: row.created_at,
  };
}

/**
 * GET /api/files/download/:id
 * Streams stored ciphertext back to an authorized room member.
 */
filesRouter.get('/download/:id', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, room_id, sender_id, original_name, mime_type, size_bytes, iv_base64, storage_key, sha256_ciphertext, created_at
       FROM shared_files
       WHERE id = $1
       LIMIT 1`,
      [req.params.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'File not found' });
    }

    const fileRow = rows[0];
    const room = await assertRoomAccess(fileRow.room_id, req.user.id, res);
    if (!room) return;

    const blobPath = resolveSafeBlobPath(fileRow.storage_key);
    const bytes = await fs.readFile(blobPath);

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${sanitizeFilename(fileRow.original_name)}.enc"`
    );
    res.setHeader('X-File-Iv', fileRow.iv_base64);
    res.setHeader('X-File-Sha256', fileRow.sha256_ciphertext);
    return res.send(bytes);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.status(404).json({ error: 'Encrypted file blob not found on server' });
    }
    return next(err);
  }
});

/**
 * DELETE /api/files/:id
 * Allows the sender or room owner to delete a shared file.
 */
filesRouter.delete('/:id', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, room_id, sender_id, original_name, mime_type, size_bytes, iv_base64, storage_key, sha256_ciphertext, created_at
       FROM shared_files
       WHERE id = $1
       LIMIT 1`,
      [req.params.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'File not found' });
    }

    const fileRow = rows[0];
    const roomRes = await query(
      'SELECT id, name, created_by, is_locked, created_at FROM rooms WHERE id = $1 LIMIT 1',
      [fileRow.room_id]
    );
    const isOwner = roomRes.rows[0]?.created_by === req.user.id;
    const isSender = fileRow.sender_id === req.user.id;

    if (!isOwner && !isSender) {
      return res.status(403).json({ error: 'Only the sender or room owner can delete this file' });
    }

    await query('DELETE FROM shared_files WHERE id = $1', [fileRow.id]);

    const blobPath = resolveSafeBlobPath(fileRow.storage_key);
    await fs.unlink(blobPath).catch(() => {});

    return res.json({ ok: true, id: fileRow.id });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /api/files/:roomId
 * Lists encrypted file metadata for a room.
 */
filesRouter.get('/:roomId', async (req, res, next) => {
  try {
    const room = await assertRoomAccess(req.params.roomId, req.user.id, res);
    if (!room) return;

    const { rows } = await query(
      `SELECT sf.id, sf.room_id, sf.sender_id, u.username AS sender_username,
              sf.original_name, sf.mime_type, sf.size_bytes, sf.iv_base64,
              sf.storage_key, sf.sha256_ciphertext, sf.created_at
       FROM shared_files sf
       LEFT JOIN users u ON u.id = sf.sender_id
       WHERE sf.room_id = $1
       ORDER BY sf.created_at DESC`,
      [req.params.roomId]
    );

    return res.json({ files: rows.map(formatFile) });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/files/:roomId
 * Stores client-side encrypted ciphertext + metadata.
 */
filesRouter.post('/:roomId', fileBodyParser, async (req, res, next) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues?.[0]?.message || 'Invalid file payload',
    });
  }

  try {
    const room = await assertRoomAccess(req.params.roomId, req.user.id, res);
    if (!room) return;

    const { originalName, mimeType, ivBase64, ciphertextBase64 } = parsed.data;
    const cipherBuffer = Buffer.from(ciphertextBase64, 'base64');

    if (cipherBuffer.length === 0) {
      return res.status(400).json({ error: 'Encrypted file payload is empty' });
    }
    if (cipherBuffer.length > env.maxFileSizeBytes) {
      return res.status(413).json({
        error: `File exceeds max allowed size (${env.maxFileSizeBytes} bytes)`,
      });
    }

    const id = randomId(12);
    const storageKey = `${randomId(16)}.enc`;
    const sha256Ciphertext = sha256Hex(cipherBuffer);
    const safeName = sanitizeFilename(originalName);

    await fs.mkdir(UPLOADS_DIR, { recursive: true });
    await fs.writeFile(resolveSafeBlobPath(storageKey), cipherBuffer);

    const { rows } = await query(
      `INSERT INTO shared_files
         (id, room_id, sender_id, original_name, mime_type, size_bytes, iv_base64, storage_key, sha256_ciphertext)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, room_id, sender_id, original_name, mime_type, size_bytes, iv_base64, storage_key, sha256_ciphertext, created_at`,
      [
        id,
        req.params.roomId,
        req.user.id,
        safeName,
        mimeType,
        cipherBuffer.length,
        ivBase64,
        storageKey,
        sha256Ciphertext,
      ]
    );

    return res.status(201).json({
      file: formatFile({ ...rows[0], sender_username: req.user.username }),
    });
  } catch (err) {
    return next(err);
  }
});
