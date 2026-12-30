import { query } from '../db/database.js';
import { socketAuthMiddleware } from '../middleware/auth.js';
import { SOCKET_EVENTS } from './events.js';
import { registerSignalingHandlers } from './signaling.js';
import { registerWhiteboardHandlers } from './whiteboard.js';
import { registerChatAndFileHandlers } from './chatAndFiles.js';

/**
 * In-memory map of `roomId -> Map<socketId, { id, username }>` for dev.
 * Production note: back this with Redis Adapter (`@socket.io/redis-adapter`).
 */
const activeRooms = new Map();

export function setupSocketServer(io) {
  io.use(socketAuthMiddleware);

  io.on('connection', (socket) => {
    const user = socket.data.user;
    console.log(`[socket] connected: ${user?.username} (${socket.id})`);

    socket.on(SOCKET_EVENTS.ROOM_JOIN, async ({ roomId } = {}) => {
      if (!roomId || typeof roomId !== 'string' || roomId.trim().length === 0) {
        return socket.emit(SOCKET_EVENTS.APP_ERROR, { message: 'Invalid roomId' });
      }
      const cleanRoomId = roomId.trim();

      // Verify room exists & respect locked rooms when DB is ready.
      try {
        const roomRes = await query(
          'SELECT id, name, created_by, is_locked, created_at FROM rooms WHERE id = $1 LIMIT 1',
          [cleanRoomId]
        );
        if (roomRes.rows.length > 0 && roomRes.rows[0].is_locked) {
          const memberRes = await query(
            'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2 LIMIT 1',
            [cleanRoomId, user.id]
          );
          if (memberRes.rows.length === 0) {
            return socket.emit(SOCKET_EVENTS.APP_ERROR, {
              message: 'This room is locked',
            });
          }
        }
      } catch (err) {
        console.error('[socket] room access check failed:', err.message);
      }

      socket.join(cleanRoomId);

      if (!activeRooms.has(cleanRoomId)) activeRooms.set(cleanRoomId, new Map());
      const roomPeers = activeRooms.get(cleanRoomId);

      // Avoid duplicate peer entry if client re-emits ROOM_JOIN.
      const existingPeers = Array.from(roomPeers.entries())
        .filter(([socketId]) => socketId !== socket.id)
        .map(([socketId, peerUser]) => ({
          socketId,
          user: peerUser,
        }));
      socket.emit(SOCKET_EVENTS.ROOM_PEERS, { roomId: cleanRoomId, peers: existingPeers });

      const alreadyPresent = roomPeers.has(socket.id);
      roomPeers.set(socket.id, user);
      if (!alreadyPresent) {
        socket.to(cleanRoomId).emit(SOCKET_EVENTS.PEER_JOINED, {
          roomId: cleanRoomId,
          socketId: socket.id,
          user,
        });
      }
    });

    socket.on(SOCKET_EVENTS.ROOM_LEAVE, ({ roomId } = {}) => {
      leaveRoom(socket, roomId);
    });

    registerSignalingHandlers(io, socket);
    registerWhiteboardHandlers(io, socket);
    registerChatAndFileHandlers(io, socket);

    socket.on('disconnecting', () => {
      for (const roomId of socket.rooms) {
        if (roomId !== socket.id) {
          leaveRoom(socket, roomId);
        }
      }
    });

    socket.on('disconnect', () => {
      console.log(`[socket] disconnected: ${user?.username} (${socket.id})`);
    });
  });
}

function leaveRoom(socket, roomId) {
  if (!roomId) return;
  socket.leave(roomId);

  const roomPeers = activeRooms.get(roomId);
  if (roomPeers) {
    roomPeers.delete(socket.id);
    if (roomPeers.size === 0) activeRooms.delete(roomId);
  }

  socket.to(roomId).emit(SOCKET_EVENTS.PEER_LEFT, {
    roomId,
    socketId: socket.id,
    user: socket.data.user,
  });
}
