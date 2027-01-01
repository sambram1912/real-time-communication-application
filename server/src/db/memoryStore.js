import fs from 'node:fs';
import path from 'node:path';

/**
 * Local dev fallback store used ONLY in local development when PostgreSQL is
 * unreachable (e.g., before DATABASE_URL is configured).
 *
 * When `persistPath` is provided, all users, rooms, chat messages, whiteboard
 * strokes, and shared file metadata are atomically persisted to disk so
 * accounts and sessions survive server restarts.
 *
 * Never enabled in production (`NODE_ENV=production` exits if Postgres fails).
 * Automatically bypassed the moment PostgreSQL connects successfully.
 */
export function createMemoryStore({ persistPath = null } = {}) {
  let users = [];
  let rooms = [];
  let roomMembers = [];
  let messages = [];
  let whiteboardStrokes = [];
  let sharedFiles = [];
  let strokeSeq = 1;

  function loadFromDisk() {
    if (!persistPath || !fs.existsSync(persistPath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(persistPath, 'utf8'));
      users = Array.isArray(raw.users) ? raw.users : [];
      rooms = Array.isArray(raw.rooms) ? raw.rooms : [];
      roomMembers = Array.isArray(raw.roomMembers) ? raw.roomMembers : [];
      messages = Array.isArray(raw.messages) ? raw.messages : [];
      whiteboardStrokes = Array.isArray(raw.whiteboardStrokes) ? raw.whiteboardStrokes : [];
      sharedFiles = Array.isArray(raw.sharedFiles) ? raw.sharedFiles : [];
      strokeSeq = Number.isFinite(raw.strokeSeq) ? raw.strokeSeq : whiteboardStrokes.length + 1;
      console.log(
        `[dev-store] loaded ${users.length} user(s) and ${rooms.length} room(s) from ${persistPath}`
      );
    } catch (err) {
      console.error(`[dev-store] failed to load ${persistPath}:`, err.message);
    }
  }

  function saveToDisk() {
    if (!persistPath) return;
    const dir = path.dirname(persistPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${persistPath}.tmp`;
    const payload = JSON.stringify(
      {
        users,
        rooms,
        roomMembers,
        messages,
        whiteboardStrokes,
        sharedFiles,
        strokeSeq,
      },
      null,
      2
    );
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, persistPath);
  }

  loadFromDisk();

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
      return {
        rows: match ? [{ id: match.id, username: match.username, email: match.email }] : [],
      };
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
        const err = new Error('duplicate key value violates unique constraint');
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
      saveToDisk();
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
      saveToDisk();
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
        .filter(Boolean)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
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
      saveToDisk();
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
        saveToDisk();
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

    // Chat messages: insert
    if (q.startsWith('INSERT INTO messages')) {
      const [id, roomId, senderId, senderUsername, text, ciphertext, iv] = params;
      const row = {
        id,
        room_id: roomId,
        sender_id: senderId,
        sender_username: senderUsername,
        text: text ?? null,
        ciphertext: ciphertext ?? null,
        iv: iv ?? null,
        created_at: new Date().toISOString(),
      };
      messages.push(row);
      saveToDisk();
      return { rows: [row] };
    }

    // Chat messages: list by room
    if (q.startsWith('SELECT') && q.includes('FROM messages') && q.includes('WHERE room_id = $1')) {
      const [roomId, limit = 100] = params;
      const roomMsgs = messages
        .filter((m) => m.room_id === roomId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      return { rows: roomMsgs.slice(-Number(limit)) };
    }

    // Whiteboard strokes: insert
    if (q.startsWith('INSERT INTO whiteboard_strokes')) {
      const [roomId, strokeJson] = params;
      const stroke = typeof strokeJson === 'string' ? JSON.parse(strokeJson) : strokeJson;
      const row = {
        id: strokeSeq++,
        room_id: roomId,
        stroke_json: stroke,
        created_at: new Date().toISOString(),
      };
      whiteboardStrokes.push(row);
      // Keep memory bounded per room in dev mode
      const forRoom = whiteboardStrokes.filter((s) => s.room_id === roomId);
      if (forRoom.length > 5000) {
        const oldestId = forRoom[0].id;
        const idx = whiteboardStrokes.findIndex((s) => s.id === oldestId);
        if (idx !== -1) whiteboardStrokes.splice(idx, 1);
      }
      saveToDisk();
      return { rows: [row] };
    }

    // Whiteboard strokes: list by room
    if (q.startsWith('SELECT') && q.includes('FROM whiteboard_strokes') && q.includes('WHERE room_id = $1')) {
      const [roomId, limit = 2000] = params;
      const rows = whiteboardStrokes
        .filter((s) => s.room_id === roomId)
        .sort((a, b) => a.id - b.id);
      return { rows: rows.slice(-Number(limit)) };
    }

    // Whiteboard strokes: clear room
    if (q.startsWith('DELETE FROM whiteboard_strokes WHERE room_id = $1')) {
      const [roomId] = params;
      for (let i = whiteboardStrokes.length - 1; i >= 0; i--) {
        if (whiteboardStrokes[i].room_id === roomId) {
          whiteboardStrokes.splice(i, 1);
        }
      }
      saveToDisk();
      return { rows: [] };
    }

    // Shared files: insert metadata
    if (q.startsWith('INSERT INTO shared_files')) {
      const [
        id,
        roomId,
        senderId,
        originalName,
        mimeType,
        sizeBytes,
        ivBase64,
        storageKey,
        sha256Ciphertext,
      ] = params;
      const row = {
        id,
        room_id: roomId,
        sender_id: senderId,
        original_name: originalName,
        mime_type: mimeType,
        size_bytes: Number(sizeBytes),
        iv_base64: ivBase64,
        storage_key: storageKey,
        sha256_ciphertext: sha256Ciphertext,
        created_at: new Date().toISOString(),
      };
      sharedFiles.push(row);
      saveToDisk();
      return { rows: [row] };
    }

    // Shared files: list by room
    if (q.startsWith('SELECT') && q.includes('FROM shared_files') && q.includes('WHERE sf.room_id = $1')) {
      const [roomId] = params;
      const rows = sharedFiles
        .filter((f) => f.room_id === roomId)
        .map((f) => {
          const sender = users.find((u) => u.id === f.sender_id);
          return { ...f, sender_username: sender?.username || 'User' };
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { rows };
    }

    // Shared files: get single file by id
    if (q.startsWith('SELECT') && q.includes('FROM shared_files') && q.includes('WHERE id = $1')) {
      const [id] = params;
      const row = sharedFiles.find((f) => f.id === id);
      return { rows: row ? [row] : [] };
    }

    // Shared files: delete by id
    if (q.startsWith('DELETE FROM shared_files WHERE id = $1')) {
      const [id] = params;
      const idx = sharedFiles.findIndex((f) => f.id === id);
      if (idx !== -1) {
        sharedFiles.splice(idx, 1);
        saveToDisk();
      }
      return { rows: [] };
    }

    throw new Error(`[memoryStore] unhandled query: ${q}`);
  }

  return {
    query: runQuery,
    connect: async () => ({
      query: runQuery,
      release: () => {},
    }),
  };
}
