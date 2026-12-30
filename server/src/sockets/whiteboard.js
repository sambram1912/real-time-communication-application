import { query } from '../db/database.js';
import { SOCKET_EVENTS } from './events.js';

function sanitizeStroke(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const fromX = Number(raw.from?.x);
  const fromY = Number(raw.from?.y);
  const toX = Number(raw.to?.x);
  const toY = Number(raw.to?.y);

  if (
    !Number.isFinite(fromX) ||
    !Number.isFinite(fromY) ||
    !Number.isFinite(toX) ||
    !Number.isFinite(toY)
  ) {
    return null;
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const width = Math.max(1, Math.min(40, Number(raw.width) || 3));
  const tool = raw.tool === 'eraser' ? 'eraser' : 'pen';
  const color =
    typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color)
      ? raw.color
      : '#0f172a';

  return {
    tool,
    color,
    width,
    from: { x: clamp01(fromX), y: clamp01(fromY) },
    to: { x: clamp01(toX), y: clamp01(toY) },
  };
}

/**
 * Collaborative whiteboard persistence & relay.
 */
export function registerWhiteboardHandlers(io, socket) {
  socket.on(SOCKET_EVENTS.WHITEBOARD_STROKE, async (payload) => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId.trim() : '';
    const stroke = sanitizeStroke(payload?.stroke);
    if (!roomId || !stroke) return;

    if (!socket.rooms.has(roomId)) {
      socket.join(roomId);
    }

    try {
      await query(
        `INSERT INTO whiteboard_strokes (room_id, stroke_json)
         VALUES ($1, $2)`,
        [roomId, JSON.stringify(stroke)]
      );
    } catch (err) {
      console.error('[whiteboard] failed to save stroke:', err.message);
    }

    socket.to(roomId).emit(SOCKET_EVENTS.WHITEBOARD_STROKE, {
      fromSocketId: socket.id,
      stroke,
    });
  });

  socket.on(SOCKET_EVENTS.WHITEBOARD_CLEAR, async (payload) => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId.trim() : '';
    if (!roomId) return;

    try {
      await query('DELETE FROM whiteboard_strokes WHERE room_id = $1', [roomId]);
    } catch (err) {
      console.error('[whiteboard] failed to clear strokes:', err.message);
    }

    socket.to(roomId).emit(SOCKET_EVENTS.WHITEBOARD_CLEAR, {
      fromSocketId: socket.id,
    });
  });

  socket.on(SOCKET_EVENTS.WHITEBOARD_REQUEST_SYNC, async (payload) => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId.trim() : '';
    if (!roomId) return;

    try {
      const { rows } = await query(
        `SELECT stroke_json
         FROM whiteboard_strokes
         WHERE room_id = $1
         ORDER BY id ASC
         LIMIT $2`,
        [roomId, 2000]
      );
      socket.emit(SOCKET_EVENTS.WHITEBOARD_SYNC, {
        strokes: rows.map((r) => r.stroke_json),
      });
    } catch (err) {
      console.error('[whiteboard] failed to sync strokes:', err.message);
    }
  });
}
