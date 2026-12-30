import { query } from '../db/database.js';
import { randomId } from '../utils/crypto.js';
import { SOCKET_EVENTS } from './events.js';

/**
 * Room chat persistence & relay + encrypted file notifications.
 */
export function registerChatAndFileHandlers(io, socket) {
  socket.on(SOCKET_EVENTS.CHAT_MESSAGE, async (payload, ack) => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId.trim() : '';
    const hasPlainText = typeof payload?.text === 'string' && payload.text.trim().length > 0;
    const hasEncrypted =
      typeof payload?.ciphertext === 'string' &&
      payload.ciphertext.length > 0 &&
      typeof payload?.iv === 'string' &&
      payload.iv.length > 0;

    if (!roomId || (!hasPlainText && !hasEncrypted)) {
      ack?.({ ok: false, error: 'Message cannot be empty' });
      return;
    }

    const user = socket.data.user;
    if (!user?.id) {
      ack?.({ ok: false, error: 'Unauthorized' });
      return;
    }

    // Ensure sender joined this socket room before broadcasting.
    if (!socket.rooms.has(roomId)) {
      socket.join(roomId);
    }

    const id = randomId(12);
    const text = hasPlainText ? payload.text.trim().slice(0, 2000) : null;
    const ciphertext = hasEncrypted ? payload.ciphertext : null;
    const iv = hasEncrypted ? payload.iv : null;

    try {
      const { rows } = await query(
        `INSERT INTO messages (id, room_id, sender_id, sender_username, text, ciphertext, iv)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, room_id, sender_id, sender_username, text, ciphertext, iv, created_at`,
        [id, roomId, user.id, user.username || 'User', text, ciphertext, iv]
      );

      const row = rows[0];
      const message = {
        id: row.id,
        roomId: row.room_id,
        sender: {
          id: row.sender_id,
          username: row.sender_username,
        },
        text: row.text ?? undefined,
        ciphertext: row.ciphertext ?? undefined,
        iv: row.iv ?? undefined,
        sentAt: row.created_at,
      };

      io.to(roomId).emit(SOCKET_EVENTS.CHAT_MESSAGE, message);
      ack?.({ ok: true, message });
    } catch (err) {
      console.error('[chat] failed to persist message:', err.message);
      ack?.({ ok: false, error: 'Could not save message' });
      socket.emit(SOCKET_EVENTS.APP_ERROR, { message: 'Could not save chat message' });
    }
  });

  socket.on(SOCKET_EVENTS.FILE_SHARED, (payload) => {
    if (!payload?.roomId || !payload?.file) return;
    socket.to(payload.roomId).emit(SOCKET_EVENTS.FILE_SHARED, {
      sender: socket.data.user,
      file: payload.file,
    });
  });
}
