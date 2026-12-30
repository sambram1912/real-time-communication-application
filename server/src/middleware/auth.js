import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const AUTH_COOKIE_NAME = 'token';

export function getCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd,
    path: '/',
  };
}

/**
 * Helper to extract a JWT from either an HttpOnly cookie (`token`)
 * or an `Authorization: Bearer <token>` header.
 */
export function extractTokenFromRequest(req) {
  if (req.cookies?.[AUTH_COOKIE_NAME]) return req.cookies[AUTH_COOKIE_NAME];
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

/**
 * Express middleware that requires a valid JWT.
 */
export function requireAuth(req, res, next) {
  const token = extractTokenFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const payload = jwt.verify(token, env.jwtSecret);
    if (!payload?.sub) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    req.user = {
      id: payload.sub,
      username: payload.username,
      email: payload.email,
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/**
 * Socket.io authentication middleware.
 * Rejects unauthenticated socket connections during the handshake.
 */
export function socketAuthMiddleware(socket, next) {
  const rawToken =
    socket.handshake.auth?.token ||
    parseCookieToken(socket.handshake.headers?.cookie);

  if (!rawToken) {
    return next(new Error('UNAUTHORIZED'));
  }

  try {
    const payload = jwt.verify(rawToken, env.jwtSecret);
    if (!payload?.sub) {
      return next(new Error('UNAUTHORIZED'));
    }
    socket.data.user = {
      id: payload.sub,
      username: payload.username,
    };
    return next();
  } catch {
    return next(new Error('UNAUTHORIZED'));
  }
}

function parseCookieToken(cookieHeader = '') {
  const pairs = cookieHeader.split(';').map((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return ['', ''];
    return [part.slice(0, idx).trim(), part.slice(idx + 1).trim()];
  });
  const entry = pairs.find(([k]) => k === AUTH_COOKIE_NAME);
  return entry ? decodeURIComponent(entry[1] || '') : null;
}
