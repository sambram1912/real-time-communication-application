import http from 'node:http';
import { pathToFileURL } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { Server as SocketIOServer } from 'socket.io';

import { env } from './config/env.js';
import { closeDb, enableMemoryFallback, getDbState, initDb, setDbState } from './db/database.js';
import { authRouter } from './routes/auth.routes.js';
import { roomsRouter } from './routes/rooms.routes.js';
import { filesRouter } from './routes/files.routes.js';
import { aiRouter } from './routes/ai.routes.js';
import { setupSocketServer } from './sockets/index.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

export function createApp() {
  const app = express();

  const allowedOrigins = new Set([
    env.clientOrigin,
    'http://localhost',
    'https://localhost',
    'capacitor://localhost',
  ]);

  const corsOptions = {
    origin(origin, callback) {
      // Allow same-origin / server-to-server requests with no Origin header.
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  };

  // Security middleware
  app.use(helmet());
  app.use(cors(corsOptions));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // Basic API rate limiting
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', apiLimiter);

  // Friendly root endpoint so opening http://localhost:4000/ in a browser shows live status.
  app.get('/', (req, res) => {
    const db = getDbState();
    const database =
      db.mode === 'memory' ? 'memory-dev-fallback' : db.connected ? 'connected' : 'disconnected';
    const info = {
      service: 'rtc-collab-server',
      status: 'ok',
      database,
      frontend: env.clientOrigin,
      endpoints: {
        health: '/api/health',
        register: 'POST /api/auth/register',
        login: 'POST /api/auth/login',
        me: 'GET /api/auth/me',
        logout: 'POST /api/auth/logout',
        rooms: '/api/rooms',
        aiStatus: 'GET /api/ai/status',
        aiAsk: 'POST /api/ai/ask',
      },
    };

    if (req.get('accept')?.includes('text/html')) {
      return res.type('html').send(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>EchoSpace API</title></head>
  <body style="font-family:system-ui,sans-serif;background:#f4f7fb;color:#0f172a;padding:40px;line-height:1.6">
    <div style="max-width:520px;margin:40px auto;background:#ffffff;border:1px solid #dfe6f0;border-radius:16px;padding:28px;box-shadow:0 10px 30px rgba(15,23,42,0.07)">
      <h1 style="margin-top:0">EchoSpace Backend Server</h1>
      <p>Status: <strong style="color:#15803d">running</strong> &nbsp;|&nbsp; Database: <strong>${database}</strong></p>
      <p>Open the web app here: <a href="${env.clientOrigin}" style="color:#2563eb;font-weight:500">${env.clientOrigin}</a></p>
      <p style="margin-bottom:0">Health endpoint: <a href="/api/health" style="color:#2563eb;font-weight:500">/api/health</a></p>
    </div>
  </body>
</html>`);
    }

    return res.json(info);
  });

  // Health check
  app.get('/api/health', (req, res) => {
    const db = getDbState();
    res.json({
      status: 'ok',
      service: 'rtc-collab-server',
      database: db.mode === 'memory' ? 'local-file-dev-store' : db.connected ? 'connected' : 'disconnected',
      ...(db.error && !env.isProd ? { databaseError: db.error } : {}),
      ...(db.mode === 'memory'
        ? { warning: 'Persistent local dev store active (data/dev-store.json). Configure DATABASE_URL for PostgreSQL.' }
        : {}),
      timestamp: new Date().toISOString(),
    });
  });

  // Fail clearly when DB isn't connected yet in dev mode (instead of cryptic 500s).
  function requireDbReady(req, res, next) {
    if (!getDbState().connected) {
      return res.status(503).json({
        error:
          'PostgreSQL is not connected. Update DATABASE_URL in server/.env (and create the rtc_collab database), then restart the server.',
      });
    }
    return next();
  }

  // REST API routes
  app.use('/api/auth', requireDbReady, authRouter);
  app.use('/api/rooms', requireDbReady, roomsRouter);
  app.use('/api/files', requireDbReady, filesRouter);
  app.use('/api/ai', aiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export function createServerWithSockets() {
  const app = createApp();
  const server = http.createServer(app);

  const allowedOrigins = new Set([
    env.clientOrigin,
    'http://localhost',
    'https://localhost',
    'capacitor://localhost',
  ]);

  const io = new SocketIOServer(server, {
    cors: {
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) return callback(null, true);
        return callback(null, false);
      },
      credentials: true,
    },
    maxHttpBufferSize: env.maxFileSizeBytes,
  });
  setupSocketServer(io);

  return { app, server, io };
}

async function start() {
  try {
    await initDb();
  } catch (err) {
    const msg = `${err.code ? `${err.code}: ` : ''}${err.message}`;
    setDbState(false, msg);
    console.error('[postgres] failed to initialize database:', msg);
    console.error(
      '[postgres] check DATABASE_URL in server/.env and confirm PostgreSQL is running.'
    );

    if (env.isProd) {
      process.exit(1);
    }

    // Enable temporary in-memory fallback in dev mode so auth/rooms can be tested immediately.
    enableMemoryFallback(msg);
    console.warn(
      '[server] WARNING: using persistent local dev store (data/dev-store.json).'
    );
    console.warn(
      '[server] Update DATABASE_URL in server/.env and restart to switch back to PostgreSQL.'
    );
  }

  const { server } = createServerWithSockets();

  server.listen(env.port, () => {
    console.log(`[server] listening on http://localhost:${env.port}`);
    console.log(`[server] accepting client origin: ${env.clientOrigin}`);
  });

  async function shutdown() {
    console.log('[server] shutting down...');
    await closeDb().catch(() => {});
    server.close(() => process.exit(0));
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Only start listening when executed directly (allows tests to import createApp).
const isDirectRun = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;

if (isDirectRun) {
  start();
}
