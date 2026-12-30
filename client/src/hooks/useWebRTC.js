import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../services/api.js';
import { SOCKET_EVENTS } from '../constants/events.js';

const DEFAULT_ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302'] }];

/**
 * Multi-user WebRTC mesh manager connected to backend `/api/rooms/ice-servers`
 * and Socket.io signaling events (`rtc:offer`, `rtc:answer`, `rtc:ice-candidate`).
 */
export function useWebRTC({ socket, roomId, localStream }) {
  const peerConnectionsRef = useRef(new Map());
  const pendingIceRef = useRef(new Map());
  const iceServersRef = useRef(DEFAULT_ICE_SERVERS);
  const localStreamRef = useRef(localStream);
  const [remotePeers, setRemotePeers] = useState([]); // [{ socketId, user, stream }]

  useEffect(() => {
    localStreamRef.current = localStream;
    // Attach newly enabled local camera/mic tracks to any existing peer connections.
    if (!localStream) return;
    for (const pc of peerConnectionsRef.current.values()) {
      const existingKinds = new Set(pc.getSenders().map((s) => s.track?.kind).filter(Boolean));
      for (const track of localStream.getTracks()) {
        if (!existingKinds.has(track.kind)) {
          pc.addTrack(track, localStream);
        }
      }
    }
  }, [localStream]);

  // Fetch STUN/TURN configuration from backend once authenticated.
  useEffect(() => {
    let active = true;
    apiRequest('/api/rooms/ice-servers')
      .then((data) => {
        if (active && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceServersRef.current = data.iceServers;
        }
      })
      .catch(() => {
        // Keep safe Google STUN fallback
      });
    return () => {
      active = false;
    };
  }, []);

  const replaceVideoTrack = useCallback((newVideoTrack) => {
    for (const pc of peerConnectionsRef.current.values()) {
      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        videoSender.replaceTrack(newVideoTrack || null).catch(() => {});
      }
    }
  }, []);

  const upsertRemotePeer = useCallback((socketId, user, stream) => {
    setRemotePeers((prev) => {
      const idx = prev.findIndex((p) => p.socketId === socketId);
      if (idx === -1) return [...prev, { socketId, user, stream }];
      const next = [...prev];
      next[idx] = {
        socketId,
        user: user || next[idx].user,
        stream: stream || next[idx].stream,
      };
      return next;
    });
  }, []);

  const closePeer = useCallback((socketId) => {
    const pc = peerConnectionsRef.current.get(socketId);
    if (pc) {
      pc.close();
      peerConnectionsRef.current.delete(socketId);
    }
    pendingIceRef.current.delete(socketId);
    setRemotePeers((prev) => prev.filter((p) => p.socketId !== socketId));
  }, []);

  const getOrCreatePeerConnection = useCallback(
    (targetSocketId, targetUser) => {
      const existing = peerConnectionsRef.current.get(targetSocketId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      peerConnectionsRef.current.set(targetSocketId, pc);

      // Attach local media tracks if camera/mic is already active.
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate && socket) {
          socket.emit(SOCKET_EVENTS.RTC_ICE_CANDIDATE, {
            roomId,
            targetSocketId,
            candidate: event.candidate,
          });
        }
      };

      pc.ontrack = (event) => {
        const remoteStream = event.streams?.[0] || new MediaStream([event.track]);
        upsertRemotePeer(targetSocketId, targetUser, remoteStream);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeer(targetSocketId);
        }
      };

      return pc;
    },
    [socket, roomId, upsertRemotePeer, closePeer]
  );

  useEffect(() => {
    if (!socket || !roomId) return;

    const flushPendingIce = async (socketId, pc) => {
      const queued = pendingIceRef.current.get(socketId);
      if (!queued || queued.length === 0) return;
      pendingIceRef.current.delete(socketId);
      for (const candidate of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // Ignore stale candidates after reconnect
        }
      }
    };

    const handleRoomPeers = async ({ peers = [] }) => {
      for (const peer of peers) {
        if (!peer?.socketId || peer.socketId === socket.id) continue;
        upsertRemotePeer(peer.socketId, peer.user, null);
        try {
          const pc = getOrCreatePeerConnection(peer.socketId, peer.user);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit(SOCKET_EVENTS.RTC_OFFER, {
            roomId,
            targetSocketId: peer.socketId,
            sdp: offer,
          });
        } catch (err) {
          console.error('[useWebRTC] failed to create offer:', err);
        }
      }
    };

    const handlePeerJoined = ({ socketId, user }) => {
      if (!socketId || socketId === socket.id) return;
      upsertRemotePeer(socketId, user, null);
    };

    const handleOffer = async ({ fromSocketId, fromUser, sdp }) => {
      if (!fromSocketId || !sdp) return;
      try {
        const pc = getOrCreatePeerConnection(fromSocketId, fromUser);
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingIce(fromSocketId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit(SOCKET_EVENTS.RTC_ANSWER, {
          roomId,
          targetSocketId: fromSocketId,
          sdp: answer,
        });
      } catch (err) {
        console.error('[useWebRTC] failed to handle offer:', err);
      }
    };

    const handleAnswer = async ({ fromSocketId, sdp }) => {
      const pc = peerConnectionsRef.current.get(fromSocketId);
      if (!pc || !sdp) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingIce(fromSocketId, pc);
      } catch (err) {
        console.error('[useWebRTC] failed to handle answer:', err);
      }
    };

    const handleIceCandidate = async ({ fromSocketId, candidate }) => {
      if (!fromSocketId || !candidate) return;
      const pc = peerConnectionsRef.current.get(fromSocketId);
      if (pc && pc.remoteDescription) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // Ignore malformed/out-of-order candidate
        }
        return;
      }
      if (!pendingIceRef.current.has(fromSocketId)) {
        pendingIceRef.current.set(fromSocketId, []);
      }
      pendingIceRef.current.get(fromSocketId).push(candidate);
    };

    const handlePeerLeft = ({ socketId }) => closePeer(socketId);

    socket.on(SOCKET_EVENTS.ROOM_PEERS, handleRoomPeers);
    socket.on(SOCKET_EVENTS.PEER_JOINED, handlePeerJoined);
    socket.on(SOCKET_EVENTS.PEER_LEFT, handlePeerLeft);
    socket.on(SOCKET_EVENTS.RTC_OFFER, handleOffer);
    socket.on(SOCKET_EVENTS.RTC_ANSWER, handleAnswer);
    socket.on(SOCKET_EVENTS.RTC_ICE_CANDIDATE, handleIceCandidate);

    return () => {
      socket.off(SOCKET_EVENTS.ROOM_PEERS, handleRoomPeers);
      socket.off(SOCKET_EVENTS.PEER_JOINED, handlePeerJoined);
      socket.off(SOCKET_EVENTS.PEER_LEFT, handlePeerLeft);
      socket.off(SOCKET_EVENTS.RTC_OFFER, handleOffer);
      socket.off(SOCKET_EVENTS.RTC_ANSWER, handleAnswer);
      socket.off(SOCKET_EVENTS.RTC_ICE_CANDIDATE, handleIceCandidate);
      for (const pc of peerConnectionsRef.current.values()) {
        pc.close();
      }
      peerConnectionsRef.current.clear();
      pendingIceRef.current.clear();
      setRemotePeers([]);
    };
  }, [socket, roomId, getOrCreatePeerConnection, upsertRemotePeer, closePeer]);

  return { remotePeers, replaceVideoTrack };
}
