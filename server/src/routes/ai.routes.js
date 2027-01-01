import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { getDbState, query } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';

export const aiRouter = Router();

// Require authentication so anonymous callers cannot spend your Gemini quota.
aiRouter.use(requireAuth);

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI requests. Please wait a minute and try again.' },
});

const historyItemSchema = z.object({
  role: z.enum(['user', 'model']),
  text: z.string().trim().min(1).max(2000),
});

const askSchema = z.object({
  prompt: z
    .string({ required_error: 'Prompt is required' })
    .trim()
    .min(1, 'Please enter a question for the AI bot')
    .max(2000, 'Prompt must be at most 2000 characters'),
  roomId: z.string().trim().max(120).optional(),
  includeRoomContext: z.boolean().optional().default(false),
  history: z.array(historyItemSchema).max(12).optional().default([]),
});

/**
 * GET /api/ai/status
 * Reports whether the server has a Gemini API key configured (never exposes the key).
 */
aiRouter.get('/status', (req, res) => {
  return res.json({
    configured: Boolean(env.geminiApiKey),
    model: env.geminiModel,
  });
});

async function loadRoomChatContext(roomId, userId) {
  if (!roomId || !getDbState().connected) return '';

  const roomRes = await query(
    'SELECT id, name, is_locked FROM rooms WHERE id = $1 LIMIT 1',
    [roomId]
  );
  if (roomRes.rows.length === 0) return '';

  const room = roomRes.rows[0];
  if (room.is_locked) {
    const memberRes = await query(
      'SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2 LIMIT 1',
      [roomId, userId]
    );
    if (memberRes.rows.length === 0) return '';
  }

  const msgRes = await query(
    `SELECT sender_username, text
     FROM messages
     WHERE room_id = $1
     ORDER BY created_at ASC
     LIMIT $2`,
    [roomId, 12]
  );

  const lines = msgRes.rows
    .filter((m) => typeof m.text === 'string' && m.text.trim())
    .map((m) => `${m.sender_username}: ${m.text.trim()}`);

  if (lines.length === 0) return '';
  return `Recent chat messages from room "${room.name}":\n${lines.join('\n')}`;
}

function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

/**
 * POST /api/ai/ask
 * Sends the prompt directly from the backend server to the Gemini API.
 */
aiRouter.post('/ask', aiLimiter, async (req, res, next) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues?.[0]?.message || 'Invalid AI prompt',
    });
  }

  if (!env.geminiApiKey) {
    return res.status(503).json({
      error:
        'AI Bot is not configured yet. Add GEMINI_API_KEY to server/.env and restart the backend.',
    });
  }

  const { prompt, roomId, includeRoomContext, history } = parsed.data;

  try {
    const roomContext = includeRoomContext
      ? await loadRoomChatContext(roomId, req.user.id).catch(() => '')
      : '';

    const systemParts = [
      'You are EchoSpace AI, a concise, helpful collaboration assistant inside a video conferencing and whiteboard app.',
      'Answer clearly in plain, readable language (use short bullet points when listing items).',
      'If recent room chat context is provided, use it accurately to summarize or answer follow-ups.',
    ];
    if (roomContext) {
      systemParts.push(roomContext);
    }

    const contents = [
      ...history.map((item) => ({
        role: item.role,
        parts: [{ text: item.text }],
      })),
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ];

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      env.geminiModel
    )}:generateContent`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Pass API key via header so it never appears in URLs or access logs.
        'x-goog-api-key': env.geminiApiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemParts.join('\n\n') }],
        },
        contents,
      }),
      signal: AbortSignal.timeout(20000),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const upstreamStatus = response.status;
      if (upstreamStatus === 401 || upstreamStatus === 403) {
        return res.status(502).json({
          error: 'Gemini API rejected the server API key. Check GEMINI_API_KEY in server/.env.',
        });
      }
      if (upstreamStatus === 429) {
        return res.status(429).json({
          error: 'Gemini API rate limit reached. Please wait a moment and try again.',
        });
      }
      const safeMsg = data?.error?.message || `Gemini API error (${upstreamStatus})`;
      return res.status(502).json({ error: safeMsg });
    }

    const reply = extractGeminiText(data);
    if (!reply) {
      return res.status(502).json({
        error: 'Gemini returned an empty response. Try rephrasing your question.',
      });
    }

    return res.json({
      reply,
      model: env.geminiModel,
      usedRoomContext: Boolean(roomContext),
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return res.status(504).json({ error: 'Gemini API request timed out. Please try again.' });
    }
    return next(err);
  }
});
