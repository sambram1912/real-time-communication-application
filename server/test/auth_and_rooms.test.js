import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createApp } from '../src/index.js';
import { pool, setDbState } from '../src/db/database.js';

/**
 * In-memory PostgreSQL query fake for testing HTTP routing, validation,
 * bcrypt password hashing, JWT HttpOnly cookies, and room transactions
 * without needing live Postgres credentials in CI or local dev setup.
 */
function createFakePgStore() {
  const users = [];
  const rooms = [];
  const roomMembers = [];

  async function runQuery(sql, params = []) {
    const q = sql.replace(/\s+/g, ' ').trim();

    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') {
      return { rows: [] };
    }

    // Auth: check duplicate email or username
    if (q.startsWith('SELECT id, username, email FROM users WHERE LOWER(email)')) {
      const [email, username] = params;
      const match = users.find(
        (u) =>
          u.email.toLowerCase() === email.toLowerCase() ||
          u.username.toLowerCase() === username.toLowerCase()
      );
      return { rows: match ? [{ id: match.id, username: match.username, email: match.email }] : [] };
    }

    // Auth: insert user
    if (q.startsWith('INSERT INTO users')) {
      const [
        id,
        username,
        email,
        passwordHash,
        fullName = null,
        profession = null,
        company = null,
        location = null,
        interests = [],
        bio = null,
      ] = params;
      const duplicate = users.some(
        (u) =>
          u.email.toLowerCase() === email.toLowerCase() ||
          u.username.toLowerCase() === username.toLowerCase()
      );
      if (duplicate) {
        const err = new Error('duplicate key value');
        err.code = '23505';
        throw err;
      }
      const row = {
        id,
        username,
        email,
        password_hash: passwordHash,
        full_name: fullName,
        profession,
        company,
        location,
        interests: Array.isArray(interests) ? interests : [],
        bio,
        created_at: new Date().toISOString(),
      };
      users.push(row);
      const { password_hash: _hidden, ...safeRow } = row;
      return { rows: [safeRow] };
    }

    // Auth: login lookup
    if (q.includes('password_hash') && q.includes('FROM users WHERE LOWER(email)')) {
      const [email] = params;
      const match = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
      return { rows: match ? [match] : [] };
    }

    // Auth: /me lookup
    if (q.startsWith('SELECT') && q.includes('FROM users WHERE id = $1')) {
      const [id] = params;
      const match = users.find((u) => u.id === id);
      if (!match) return { rows: [] };
      const { password_hash: _hidden, ...safeRow } = match;
      return { rows: [safeRow] };
    }

    // Auth: update profile
    if (q.startsWith('UPDATE users SET')) {
      const [fullName, profession, company, location, interests, bio, id] = params;
      const match = users.find((u) => u.id === id);
      if (!match) return { rows: [] };
      match.full_name = fullName ?? null;
      match.profession = profession ?? null;
      match.company = company ?? null;
      match.location = location ?? null;
      match.interests = Array.isArray(interests) ? interests : [];
      match.bio = bio ?? null;
      const { password_hash: _hidden, ...safeRow } = match;
      return { rows: [safeRow] };
    }

    // Rooms: list rooms for user
    if (q.includes('FROM rooms r INNER JOIN room_members rm')) {
      const [userId] = params;
      const rows = roomMembers
        .filter((m) => m.user_id === userId)
        .map((m) => {
          const r = rooms.find((room) => room.id === m.room_id);
          return r ? { ...r, role: m.role } : null;
        })
        .filter(Boolean);
      return { rows };
    }

    // Rooms: insert room
    if (q.startsWith('INSERT INTO rooms')) {
      const [id, name, createdBy] = params;
      const row = {
        id,
        name,
        created_by: createdBy,
        is_locked: false,
        created_at: new Date().toISOString(),
      };
      rooms.push(row);
      return { rows: [row] };
    }

    // Rooms: insert room member
    if (q.startsWith('INSERT INTO room_members')) {
      const [roomId, userId, role = 'participant'] = params;
      const existing = roomMembers.find((m) => m.room_id === roomId && m.user_id === userId);
      if (!existing) {
        roomMembers.push({
          room_id: roomId,
          user_id: userId,
          role: q.includes("'owner'") ? 'owner' : role,
          joined_at: new Date().toISOString(),
        });
      }
      return { rows: [] };
    }

    // Rooms: get room by id
    if (q.startsWith('SELECT id, name, created_by, is_locked, created_at FROM rooms WHERE id = $1')) {
      const [id] = params;
      const room = rooms.find((r) => r.id === id);
      return { rows: room ? [room] : [] };
    }

    // Rooms: check membership
    if (q.startsWith('SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2')) {
      const [roomId, userId] = params;
      const m = roomMembers.find((entry) => entry.room_id === roomId && entry.user_id === userId);
      return { rows: m ? [{ role: m.role }] : [] };
    }

    throw new Error(`Unhandled fake query: ${q}`);
  }

  return {
    users,
    rooms,
    roomMembers,
    query: runQuery,
    connect: async () => ({
      query: runQuery,
      release: () => {},
    }),
  };
}

function extractAuthCookie(response) {
  const raw = response.headers.getSetCookie?.() || [];
  const tokenCookie = raw.find((c) => c.startsWith('token='));
  return { rawCookie: tokenCookie || '', headerPair: tokenCookie ? tokenCookie.split(';')[0] : '' };
}

describe('Auth & Rooms API integration', () => {
  let server;
  let baseUrl;
  let fakeDb;
  let originalQuery;
  let originalConnect;
  let userCookie = '';
  let secondUserCookie = '';
  let createdRoomId = '';

  before(async () => {
    fakeDb = createFakePgStore();
    originalQuery = pool.query;
    originalConnect = pool.connect;
    pool.query = fakeDb.query;
    pool.connect = fakeDb.connect;
    setDbState(true, null);

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    pool.query = originalQuery;
    pool.connect = originalConnect;
    setDbState(false, null);
    await new Promise((resolve) => server.close(resolve));
  });

  it('GET /api/health reports connected status', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.status, 'ok');
    assert.equal(data.database, 'connected');
  });

  it('returns 503 clearly when database is disconnected', async () => {
    setDbState(false, '28P01: password auth failed');
    try {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@b.com', password: 'password123' }),
      });
      const data = await res.json();
      assert.equal(res.status, 503);
      assert.match(data.error, /PostgreSQL is not connected/i);
    } finally {
      setDbState(true, null);
    }
  });

  it('POST /api/auth/register rejects invalid input with 400', async () => {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'a', email: 'not-an-email', password: 'short' }),
    });
    assert.equal(res.status, 400);
  });

  it('POST /api/auth/register creates user, hashes password, and sets HttpOnly JWT cookie', async () => {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Alex_Dev',
        email: 'Alex@Example.com',
        password: 'StrongPassword123!',
        fullName: 'Alex Rivera',
        profession: 'Software Engineer',
        company: 'SyncRoom Labs',
        location: 'Bengaluru',
        interests: 'WebRTC, AI, webrtc, Design',
        bio: 'Building real-time apps',
      }),
    });
    const data = await res.json();
    assert.equal(res.status, 201);
    assert.equal(data.user.username, 'Alex_Dev');
    assert.equal(data.user.email, 'alex@example.com');
    assert.equal(data.user.fullName, 'Alex Rivera');
    assert.equal(data.user.profession, 'Software Engineer');
    assert.equal(data.user.company, 'SyncRoom Labs');
    assert.equal(data.user.location, 'Bengaluru');
    assert.deepEqual(data.user.interests, ['WebRTC', 'AI', 'Design']);
    assert.equal(data.user.bio, 'Building real-time apps');
    assert.equal('password_hash' in data.user, false);

    // Ensure password was actually bcrypt-hashed in DB.
    assert.match(fakeDb.users[0].password_hash, /^\$2[aby]\$12\$/);

    const { rawCookie, headerPair } = extractAuthCookie(res);
    assert.match(rawCookie, /HttpOnly/i);
    assert.match(rawCookie, /SameSite=Lax/i);
    userCookie = headerPair;
    assert.ok(userCookie.startsWith('token='));
  });

  it('POST /api/auth/register rejects duplicate email/username (case-insensitive) with 409', async () => {
    const dupEmail = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'SomeoneElse',
        email: 'ALEX@example.com',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(dupEmail.status, 409);

    const dupUser = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alex_dev',
        email: 'other@example.com',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(dupUser.status, 409);
  });

  it('GET /api/auth/me requires valid session cookie', async () => {
    const noCookie = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(noCookie.status, 401);

    const badCookie = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: 'token=invalid.jwt.value' },
    });
    assert.equal(badCookie.status, 401);

    const valid = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: userCookie },
    });
    const data = await valid.json();
    assert.equal(valid.status, 200);
    assert.equal(data.user.email, 'alex@example.com');
  });

  it('POST /api/auth/login rejects wrong password and unknown email with generic 401', async () => {
    const wrongPass = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alex@example.com', password: 'WrongPassword!' }),
    });
    const wrongPassData = await wrongPass.json();
    assert.equal(wrongPass.status, 401);

    const unknownEmail = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'WrongPassword!' }),
    });
    const unknownEmailData = await unknownEmail.json();
    assert.equal(unknownEmail.status, 401);
    assert.equal(wrongPassData.error, unknownEmailData.error);
  });

  it('POST /api/auth/login succeeds with mixed-case email and valid password', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ALEX@Example.com', password: 'StrongPassword123!' }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.user.username, 'Alex_Dev');
    assert.ok(extractAuthCookie(res).headerPair.startsWith('token='));
  });

  it('Rooms lifecycle: auth required, create, list, join unlocked, block locked, 404 missing', async () => {
    const unauth = await fetch(`${baseUrl}/api/rooms`);
    assert.equal(unauth.status, 401);

    const createRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ name: 'Design Review' }),
    });
    const created = await createRes.json();
    assert.equal(createRes.status, 201);
    assert.equal(created.room.role, 'owner');
    createdRoomId = created.room.id;

    const listRes = await fetch(`${baseUrl}/api/rooms`, {
      headers: { Cookie: userCookie },
    });
    const listed = await listRes.json();
    assert.equal(listRes.status, 200);
    assert.equal(listed.rooms.length, 1);
    assert.equal(listed.rooms[0].id, createdRoomId);

    // Register a second user and verify joining unlocked room works.
    const reg2 = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Sam_Peer',
        email: 'sam@example.com',
        password: 'AnotherStrongPassword1!',
      }),
    });
    secondUserCookie = extractAuthCookie(reg2).headerPair;

    const joinRes = await fetch(`${baseUrl}/api/rooms/${encodeURIComponent(createdRoomId)}`, {
      headers: { Cookie: secondUserCookie },
    });
    const joined = await joinRes.json();
    assert.equal(joinRes.status, 200);
    assert.equal(joined.room.role, 'participant');

    // Missing room -> 404
    const missing = await fetch(`${baseUrl}/api/rooms/does-not-exist`, {
      headers: { Cookie: userCookie },
    });
    assert.equal(missing.status, 404);

    // Locked room blocks non-members -> 403
    fakeDb.rooms.push({
      id: 'private-locked-room',
      name: 'Secret',
      created_by: fakeDb.users[0].id,
      is_locked: true,
      created_at: new Date().toISOString(),
    });
    const lockedRes = await fetch(`${baseUrl}/api/rooms/private-locked-room`, {
      headers: { Cookie: secondUserCookie },
    });
    assert.equal(lockedRes.status, 403);
  });

  it('PATCH /api/auth/profile updates profile fields for authenticated user', async () => {
    const unauth = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profession: 'Designer' }),
    });
    assert.equal(unauth.status, 401);

    const res = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        fullName: 'Alex R.',
        profession: 'Staff Engineer',
        company: 'Acme',
        location: 'Remote',
        interests: ['Security', 'Video'],
        bio: 'Updated bio',
      }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.user.profession, 'Staff Engineer');
    assert.deepEqual(data.user.interests, ['Security', 'Video']);
  });

  it('POST /api/auth/logout clears the auth cookie', async () => {
    const res = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: userCookie },
    });
    assert.equal(res.status, 200);
    assert.match(extractAuthCookie(res).rawCookie, /token=;/);
  });
});
