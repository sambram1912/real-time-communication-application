import { io } from 'socket.io-client';
import { API_BASE } from './api.js';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || API_BASE || undefined;

/**
 * Creates a Socket.io client that stays disconnected until explicitly connected
 * inside an authenticated room session.
 */
export function createSocket() {
  return io(SOCKET_URL, {
    autoConnect: false,
    withCredentials: true,
    transports: ['websocket', 'polling'],
  });
}
