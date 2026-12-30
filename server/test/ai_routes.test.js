import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

import { createApp } from '../src/index.js';
import { env } from '../src/config/env.js';

describe('Gemini AI Bot API', () => {
  let server;
  let baseUrl;
  let authCookie;
  let originalKey;
  let originalFetch;

  before(async () => {
    originalKey = env.geminiApiKey;
    originalFetch = global.fetch;

    const token = jwt.sign(
      { sub: 'user-ai-test', username: 'AiTester', email: 'ai@example.com' },
      env.jwtSecret,
      { expiresIn: '1h' }
    );
    authCookie = `token=${token}`;

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    env.geminiApiKey = originalKey;
    global.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
  });

  it('requires authentication on /api/ai/status and /api/ai/ask', async () => {
    const s = await originalFetch(`${baseUrl}/api/ai/status`);
    assert.equal(s.status, 401);

    const a = await originalFetch(`${baseUrl}/api/ai/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'hello' }),
    });
    assert.equal(a.status, 401);
  });

  it('reports configured: false and returns 503 when GEMINI_API_KEY is unset', async () => {
    env.geminiApiKey = '';
    const s = await originalFetch(`${baseUrl}/api/ai/status`, {
      headers: { Cookie: authCookie },
    });
    const statusData = await s.json();
    assert.equal(s.status, 200);
    assert.equal(statusData.configured, false);

    const ask = await originalFetch(`${baseUrl}/api/ai/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: authCookie },
      body: JSON.stringify({ prompt: 'What is WebRTC?' }),
    });
    assert.equal(ask.status, 503);
  });

  it('rejects empty prompt with 400', async () => {
    env.geminiApiKey = 'fake-server-key-for-unit-test';
    const res = await originalFetch(`${baseUrl}/api/ai/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: authCookie },
      body: JSON.stringify({ prompt: '   ' }),
    });
    assert.equal(res.status, 400);
  });

  it('calls Gemini server-side using x-goog-api-key header (not URL) and returns reply', async () => {
    env.geminiApiKey = 'fake-server-key-for-unit-test';
    let capturedUrl = '';
    let capturedKeyHeader = '';

    global.fetch = async (url, opts) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        capturedUrl = String(url);
        capturedKeyHeader = opts?.headers?.['x-goog-api-key'] || '';
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'WebRTC enables peer-to-peer audio, video, and data.' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, opts);
    };

    const res = await originalFetch(`${baseUrl}/api/ai/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: authCookie },
      body: JSON.stringify({ prompt: 'What is WebRTC?', includeRoomContext: false }),
    });
    const data = await res.json();

    assert.equal(res.status, 200);
    assert.equal(data.reply, 'WebRTC enables peer-to-peer audio, video, and data.');
    assert.equal(capturedKeyHeader, 'fake-server-key-for-unit-test');
    assert.equal(capturedUrl.includes('fake-server-key-for-unit-test'), false);
    assert.equal(capturedUrl.includes('key='), false);
  });

  it('maps upstream 429 cleanly without leaking the API key', async () => {
    env.geminiApiKey = 'secret-gemini-key-xyz';
    global.fetch = async (url, opts) => {
      if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
        return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(url, opts);
    };

    const res = await originalFetch(`${baseUrl}/api/ai/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: authCookie },
      body: JSON.stringify({ prompt: 'Hi bot', includeRoomContext: false }),
    });
    const text = await res.text();
    assert.equal(res.status, 429);
    assert.equal(text.includes('secret-gemini-key-xyz'), false);
  });
});
