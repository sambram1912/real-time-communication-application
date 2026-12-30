import { SOCKET_EVENTS } from './events.js';

/**
 * Verifies both sender and target sockets belong to the same `roomId`
 * before relaying WebRTC signaling messages.
 */
function canRelayToTarget(io, socket, roomId, targetSocketId) {
  if (!roomId || !targetSocketId || targetSocketId === socket.id) return false;
  if (!socket.rooms.has(roomId)) return false;

  const targetSocket = io.sockets.sockets.get(targetSocketId);
  if (!targetSocket) return false;
  return targetSocket.rooms.has(roomId);
}

/**
 * WebRTC signaling handlers (SDP offer/answer, ICE candidates, media state).
 */
export function registerSignalingHandlers(io, socket) {
  socket.on(SOCKET_EVENTS.RTC_OFFER, (payload) => {
    if (!payload?.sdp || !canRelayToTarget(io, socket, payload.roomId, payload.targetSocketId)) {
      return;
    }
    io.to(payload.targetSocketId).emit(SOCKET_EVENTS.RTC_OFFER, {
      fromSocketId: socket.id,
      fromUser: socket.data.user,
      roomId: payload.roomId,
      sdp: payload.sdp,
    });
  });

  socket.on(SOCKET_EVENTS.RTC_ANSWER, (payload) => {
    if (!payload?.sdp || !canRelayToTarget(io, socket, payload.roomId, payload.targetSocketId)) {
      return;
    }
    io.to(payload.targetSocketId).emit(SOCKET_EVENTS.RTC_ANSWER, {
      fromSocketId: socket.id,
      fromUser: socket.data.user,
      roomId: payload.roomId,
      sdp: payload.sdp,
    });
  });

  socket.on(SOCKET_EVENTS.RTC_ICE_CANDIDATE, (payload) => {
    if (
      !payload?.candidate ||
      !canRelayToTarget(io, socket, payload.roomId, payload.targetSocketId)
    ) {
      return;
    }
    io.to(payload.targetSocketId).emit(SOCKET_EVENTS.RTC_ICE_CANDIDATE, {
      fromSocketId: socket.id,
      roomId: payload.roomId,
      candidate: payload.candidate,
    });
  });

  socket.on(SOCKET_EVENTS.MEDIA_STATE, (payload) => {
    if (!payload?.roomId || !socket.rooms.has(payload.roomId)) return;
    socket.to(payload.roomId).emit(SOCKET_EVENTS.MEDIA_STATE, {
      socketId: socket.id,
      userId: socket.data.user?.id,
      micMuted: Boolean(payload.micMuted),
      camOff: Boolean(payload.camOff),
      screenSharing: Boolean(payload.screenSharing),
    });
  });
}
