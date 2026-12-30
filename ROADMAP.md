# Step-by-Step Implementation Roadmap

Each milestone maps directly to `TODO (Step N)` comments inside the codebase. Finish and test one step before moving to the next.

---

## Step 1 — Environment & Smoke Check
**Goal:** Confirm both apps boot cleanly and talk to each other through the Vite proxy.
- Copy `server/.env.example` → `server/.env`, set `DATABASE_URL` to your running PostgreSQL database, and replace `JWT_SECRET` with a random 64-byte hex string:
  ```bash
  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
  ```
- Run `npm install && npm run dev` in both `server/` and `client/`.
- Visit `http://localhost:5173/api/health` and confirm `{ "status": "ok" }`.

---

## Step 2 — User Authentication & Rooms API
**Files to edit:**
- `server/src/routes/auth.routes.js`
- `server/src/routes/rooms.routes.js`
- `server/src/middleware/auth.js` (review)
- `client/src/pages/LobbyPage.jsx`

**What to build:**
1. Validate register/login input with `zod`.
2. Hash passwords with `bcrypt.hash(password, 12)` and verify with `bcrypt.compare`.
3. Store users in the `users` PostgreSQL table using parameterized queries (`$1, $2, ...`); never return `password_hash`.
4. Set signed JWT in an `HttpOnly`, `SameSite=Lax` cookie (`secure: env.isProd`).
5. Implement `POST /api/rooms`, `GET /api/rooms`, and `GET /api/rooms/:roomId` using `requireAuth`.
6. Check that Socket.io rejects unauthenticated connections (`socketAuthMiddleware`).

**Done when:** You can register, log out, log back in, refresh `/lobby` without losing your session, and create a persisted room.

---

## Step 3 — Multi-User Video Calling (WebRTC Mesh)
**Files to edit:**
- `client/src/hooks/useLocalMedia.js`
- `client/src/hooks/useWebRTC.js`
- `server/src/sockets/signaling.js`
- `server/src/sockets/index.js`

**What to build:**
1. Confirm `startCamera()` captures video/audio and renders in your local `<VideoTile />`.
2. Fetch STUN/TURN servers from `GET /api/rooms/ice-servers`.
3. On `room:peers`, create an `RTCPeerConnection` per existing peer, attach local tracks, send `rtc:offer`.
4. Handle `rtc:offer` → `rtc:answer` and `rtc:ice-candidate` (buffer candidates until `remoteDescription` is set).
5. On `pc.ontrack`, add the remote stream to `remotePeers`.
6. Validate on the server that sender and target belong to the same room before relaying signals.

**Done when:** Opening the same room in 2–3 browser tabs shows live two-way audio and video.

---

## Step 4 — Screen Sharing & Media State Sync
**Files to edit:**
- `client/src/hooks/useLocalMedia.js`
- `client/src/hooks/useWebRTC.js`
- `server/src/sockets/signaling.js`

**What to build:**
1. Call `navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })`.
2. Use `replaceVideoTrack(screenTrack)` (`RTCRtpSender.replaceTrack`) so peers see your screen without renegotiating.
3. Listen to `screenTrack.onended` to automatically restore the camera track.
4. Emit `media:state` so remote `<VideoTile />` badges reflect mute/camera/screen-share status.

**Done when:** Clicking **Share Screen** switches your tile for all peers and stopping restores your camera.

---

## Step 5 — Collaborative Whiteboard
**Files to edit:**
- `client/src/components/Whiteboard.jsx`
- `server/src/sockets/whiteboard.js`

**What to build:**
1. Handle pointer events (`onPointerDown`, `onPointerMove`, `onPointerUp`) for mouse + touch support.
2. Normalize coordinates to `0..1` so strokes align across different screen sizes.
3. Draw locally immediately, then emit `whiteboard:stroke`.
4. Support pen, eraser, color, brush size, and clear.
5. Add room stroke history (bounded array) so new joiners receive `whiteboard:sync`.

**Done when:** Drawing in one tab appears in real time in every other tab in the same room.

---

## Step 6 — Chat & Encrypted File Sharing
**Files to edit:**
- `client/src/services/crypto.js`
- `client/src/components/FileSharePanel.jsx`
- `client/src/components/ChatPanel.jsx`
- `server/src/routes/files.routes.js`
- `server/src/sockets/chatAndFiles.js`

**What to build:**
1. Implement `generateRoomKey`, `exportKeyToBase64`, `importKeyFromBase64`, `encryptBytes`, and `decryptBytes` using `window.crypto.subtle` (AES-256-GCM + random 12-byte IV per message/file).
2. Share the key via the URL hash fragment (`#k=<base64>`) — browsers never send `#fragment` to the server.
3. Encrypt files client-side before `POST /api/files/:roomId`. Store only ciphertext + IV + SHA-256 checksum on the server.
4. Enforce file size limits and sanitize download filenames (`Content-Disposition: attachment`).
5. Broadcast `file:shared` and wire `chat:message` subscription in `ChatPanel.jsx`.

**Done when:** A peer downloads and decrypts a shared file cleanly, while the raw file saved in `server/uploads/` is unreadable ciphertext.

---

## Step 7 — E2EE & Security Hardening
**What to tackle:**
1. Encrypt chat messages with `services/crypto.js` before emitting over Socket.io.
2. Enforce strict rate limiting on `/api/auth/login` and `/api/auth/register`.
3. Validate room membership in every REST and Socket.io handler (prevent IDOR).
4. Add CSRF protection / strict `SameSite` cookie checks and HTTPS in production.
5. Generate short-lived TURN credentials (e.g., `coturn` REST API) instead of static secrets.
6. *Stretch goal:* Explore WebRTC Encoded Transform (Insertable Streams) for true end-to-end encrypted audio/video frames.
