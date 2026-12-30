import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../db/database.js';
import { env } from '../config/env.js';
import {
  AUTH_COOKIE_NAME,
  getCookieOptions,
  requireAuth,
} from '../middleware/auth.js';
import { randomId } from '../utils/crypto.js';

export const authRouter = Router();

const BCRYPT_ROUNDS = 12;
// Pre-computed hash used on unknown-email logins so response timing stays closer to real lookups.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('invalid-timing-mitigation-placeholder', BCRYPT_ROUNDS);

const USER_PUBLIC_COLUMNS =
  'id, username, email, full_name, profession, company, location, interests, bio, created_at';

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

const optionalText = (maxLen) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null));

const interestsSchema = z
  .union([z.array(z.string()), z.string()])
  .optional()
  .nullable()
  .transform((value) => {
    const rawList = Array.isArray(value)
      ? value
      : typeof value === 'string'
        ? value.split(',')
        : [];
    const seen = new Set();
    const cleaned = [];
    for (const item of rawList) {
      const tag = String(item).trim().slice(0, 32);
      const lower = tag.toLowerCase();
      if (tag && !seen.has(lower)) {
        seen.add(lower);
        cleaned.push(tag);
      }
      if (cleaned.length >= 12) break;
    }
    return cleaned;
  });

const profileFieldsShape = {
  fullName: optionalText(80),
  profession: optionalText(80),
  company: optionalText(80),
  location: optionalText(80),
  interests: interestsSchema,
  bio: optionalText(300),
};

const registerSchema = z.object({
  username: z
    .string({ required_error: 'Username is required' })
    .trim()
    .min(2, 'Username must be at least 2 characters')
    .max(32, 'Username must be at most 32 characters')
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      'Username can only contain letters, numbers, underscores, and hyphens'
    ),
  email: z
    .string({ required_error: 'Email is required' })
    .trim()
    .toLowerCase()
    .email('Please provide a valid email address')
    .max(254, 'Email is too long'),
  password: z
    .string({ required_error: 'Password is required' })
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
  ...profileFieldsShape,
});

const profileUpdateSchema = z.object(profileFieldsShape);

const loginSchema = z.object({
  email: z
    .string({ required_error: 'Email is required' })
    .trim()
    .toLowerCase()
    .email('Please provide a valid email address')
    .max(254, 'Email is too long'),
  password: z
    .string({ required_error: 'Password is required' })
    .min(1, 'Password is required')
    .max(128, 'Password is too long'),
});

function formatUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    fullName: row.full_name || null,
    profession: row.profession || null,
    company: row.company || null,
    location: row.location || null,
    interests: Array.isArray(row.interests) ? row.interests : [],
    bio: row.bio || null,
    createdAt: row.created_at,
  };
}

function issueAuthCookie(res, user) {
  const token = jwt.sign(
    {
      sub: user.id,
      username: user.username,
      email: user.email,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );

  // Align cookie lifetime with JWT `exp` claim.
  const decoded = jwt.decode(token);
  const maxAge = decoded?.exp ? Math.max(decoded.exp * 1000 - Date.now(), 0) : 24 * 60 * 60 * 1000;

  res.cookie(AUTH_COOKIE_NAME, token, {
    ...getCookieOptions(),
    maxAge,
  });
}

function formatValidationError(zodError) {
  const firstIssue = zodError.issues?.[0];
  return {
    error: firstIssue?.message || 'Invalid request data',
    fields: zodError.flatten().fieldErrors,
  };
}

/**
 * POST /api/auth/register
 * Body: { username, email, password, fullName?, profession?, company?, location?, interests?, bio? }
 */
authRouter.post('/register', authLimiter, async (req, res, next) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(formatValidationError(parsed.error));
  }

  const { username, email, password, fullName, profession, company, location, interests, bio } =
    parsed.data;

  try {
    const existing = await query(
      'SELECT id, username, email FROM users WHERE LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($2) LIMIT 1',
      [email, username]
    );

    if (existing.rows.length > 0) {
      const match = existing.rows[0];
      const conflictField =
        match.email.toLowerCase() === email.toLowerCase() ? 'email' : 'username';
      return res.status(409).json({
        error: `An account with that ${conflictField} already exists`,
      });
    }

    const id = randomId(16);
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const { rows } = await query(
      `INSERT INTO users
         (id, username, email, password_hash, full_name, profession, company, location, interests, bio)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${USER_PUBLIC_COLUMNS}`,
      [id, username, email, passwordHash, fullName, profession, company, location, interests, bio]
    );

    const user = formatUser(rows[0]);
    issueAuthCookie(res, user);
    return res.status(201).json({ user });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Username or email is already taken' });
    }
    return next(err);
  }
});

/**
 * POST /api/auth/login
 * Body: { email, password }
 */
authRouter.post('/login', authLimiter, async (req, res, next) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(formatValidationError(parsed.error));
  }

  const { email, password } = parsed.data;

  try {
    const { rows } = await query(
      `SELECT ${USER_PUBLIC_COLUMNS}, password_hash
       FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [email]
    );

    const row = rows[0];
    const hashToCheck = row ? row.password_hash : DUMMY_PASSWORD_HASH;
    const passwordValid = await bcrypt.compare(password, hashToCheck);

    if (!row || !passwordValid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = formatUser(row);
    issueAuthCookie(res, user);
    return res.json({ user });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/auth/logout
 * Clears the auth cookie.
 */
authRouter.post('/logout', (req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, getCookieOptions());
  return res.json({ ok: true });
});

/**
 * GET /api/auth/me
 * Returns the authenticated user backed by PostgreSQL (rejects stale tokens for deleted users).
 */
authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT ${USER_PUBLIC_COLUMNS} FROM users WHERE id = $1 LIMIT 1`,
      [req.user.id]
    );

    if (rows.length === 0) {
      res.clearCookie(AUTH_COOKIE_NAME, getCookieOptions());
      return res.status(401).json({ error: 'Session is no longer valid' });
    }

    return res.json({ user: formatUser(rows[0]) });
  } catch (err) {
    return next(err);
  }
});

/**
 * PATCH /api/auth/profile
 * Updates optional profile details (full name, profession, company, location, interests, bio).
 */
authRouter.patch('/profile', requireAuth, async (req, res, next) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(formatValidationError(parsed.error));
  }

  const { fullName, profession, company, location, interests, bio } = parsed.data;

  try {
    const { rows } = await query(
      `UPDATE users
       SET full_name = $1,
           profession = $2,
           company = $3,
           location = $4,
           interests = $5,
           bio = $6
       WHERE id = $7
       RETURNING ${USER_PUBLIC_COLUMNS}`,
      [fullName, profession, company, location, interests, bio, req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.json({ user: formatUser(rows[0]) });
  } catch (err) {
    return next(err);
  }
});
