import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { io } = require('../client/node_modules/socket.io-client');

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:4000';

async function waitForHealth() {
  for (let i = 0; i < 15; i++) {
    try {
      const res = await fetch(`${FRONTEND_URL}/api/health`);
      if (res.ok) return res.json();
    } catch {
      // retry while server boots
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${FRONTEND_URL}/api/health`);
}

async function main() {
  // 1. Health check via Vite proxy (verifies frontend -> backend link)
  const health = await waitForHealth();
  assert.equal(health.status, 'ok');
  console.log(`[smoke] health OK (db=${health.database})`);

  // 2. Register & session cookie check
  const stamp = Date.now();
  const email = `smoke_${stamp}@example.com`;
  const username = `smoke_${stamp % 1000000}`;
  const regRes = await fetch(`${FRONTEND_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, email, password: 'SmokePassword123!' }),
  });
  assert.equal(regRes.status, 201, 'register should return 201');
  const cookie = regRes.headers.getSetCookie()[0].split(';')[0];
  const token = cookie.split('=')[1];
  console.log('[smoke] auth register OK');

  const meRes = await fetch(`${FRONTEND_URL}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(meRes.status, 200);
  console.log('[smoke] auth /me OK');

  // 3. ICE servers + AI status
  const iceRes = await fetch(`${FRONTEND_URL}/api/rooms/ice-servers`, {
    headers: { Cookie: cookie },
  });
  assert.equal(iceRes.status, 200);
  const iceData = await iceRes.json();
  assert.ok(Array.isArray(iceData.iceServers) && iceData.iceServers.length > 0);
  console.log('[smoke] WebRTC ICE servers OK');

  const aiRes = await fetch(`${FRONTEND_URL}/api/ai/status`, { headers: { Cookie: cookie } });
  assert.equal(aiRes.status, 200);
  const aiData = await aiRes.json();
  console.log(`[smoke] AI status OK (configured=${aiData.configured}, model=${aiData.model})`);

  // 4. Create room & verify fetch
  const roomRes = await fetch(`${FRONTEND_URL}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'Pipeline Smoke Room' }),
  });
  assert.equal(roomRes.status, 201);
  const { room } = await roomRes.json();
  const fetchRoom = await fetch(`${FRONTEND_URL}/api/rooms/${encodeURIComponent(room.id)}`, {
    headers: { Cookie: cookie },
  });
  assert.equal(fetchRoom.status, 200);
  console.log('[smoke] rooms create/fetch OK');

  // 5. Encrypted file upload -> list -> download -> delete
  const cipherSample = Buffer.from('pipeline-ciphertext-sample');
  const upRes = await fetch(`${FRONTEND_URL}/api/files/${encodeURIComponent(room.id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      originalName: 'smoke.txt',
      mimeType: 'text/plain',
      ivBase64: 'AAAAAAAAAAAAAAAA',
      ciphertextBase64: cipherSample.toString('base64'),
    }),
  });
  assert.equal(upRes.status, 201);
  const { file } = await upRes.json();

  const dlRes = await fetch(`${FRONTEND_URL}/api/files/download/${encodeURIComponent(file.id)}`, {
    headers: { Cookie: cookie },
  });
  assert.equal(dlRes.status, 200);
  assert.ok(Buffer.from(await dlRes.arrayBuffer()).equals(cipherSample));

  const delRes = await fetch(`${FRONTEND_URL}/api/files/${encodeURIComponent(file.id)}`, {
    method: 'DELETE',
    headers: { Cookie: cookie },
  });
  assert.equal(delRes.status, 200);
  console.log('[smoke] files upload/download/delete OK');

  // 6. Socket.io chat persistence + whiteboard stroke/clear
  const socket = io(BACKEND_URL, { auth: { token }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
  });
  socket.emit('room:join', { roomId: room.id });

  const ack = await new Promise((resolve) =>
    socket.emit('chat:message', { roomId: room.id, text: 'Pipeline check' }, resolve)
  );
  assert.equal(ack?.ok, true);

  const msgs = await (
    await fetch(`${FRONTEND_URL}/api/rooms/${encodeURIComponent(room.id)}/messages`, {
      headers: { Cookie: cookie },
    })
  ).json();
  assert.equal(msgs.messages.length, 1);

  socket.emit('whiteboard:stroke', {
    roomId: room.id,
    stroke: {
      tool: 'pen',
      color: '#2563eb',
      width: 3,
      from: { x: 0.1, y: 0.1 },
      to: { x: 0.5, y: 0.5 },
    },
  });
  await new Promise((r) => setTimeout(r, 150));
  const wb1 = await (
    await fetch(`${FRONTEND_URL}/api/rooms/${encodeURIComponent(room.id)}/whiteboard`, {
      headers: { Cookie: cookie },
    })
  ).json();
  assert.equal(wb1.strokes.length, 1);

  socket.emit('whiteboard:clear', { roomId: room.id });
  await new Promise((r) => setTimeout(r, 150));
  const wb2 = await (
    await fetch(`${FRONTEND_URL}/api/rooms/${encodeURIComponent(room.id)}/whiteboard`, {
      headers: { Cookie: cookie },
    })
  ).json();
  assert.equal(wb2.strokes.length, 0);
  socket.disconnect();
  console.log('[smoke] socket chat & whiteboard OK');

  // 7. Logout
  const outRes = await fetch(`${FRONTEND_URL}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(outRes.status, 200);
  console.log('[smoke] ALL frontend <-> backend checks passed');
}

main().catch((err) => {
  console.error('[smoke] FAILED:', err);
  process.exit(1);
});
