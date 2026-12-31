# SyncRoom â€” Deep Technical Guide

This document is the complete technical reference for **SyncRoom** â€” architecture, every folder and file, PostgreSQL schema, REST API, Socket.io protocol, WebRTC media flow, Gemini AI Bot, encrypted file sharing, mobile app (Capacitor), security model, CI/CD pipelines, and troubleshooting.

For mobile build instructions, see [`MOBILE_APP.md`](./MOBILE_APP.md). For the original learning plan, see [`ROADMAP.md`](./ROADMAP.md).

---

## Table of Contents

1. [System Overview & Implementation Status](#1-system-overview--implementation-status)
2. [High-Level Architecture](#2-high-level-architecture)
3. [Complete Project Structure](#3-complete-project-structure)
4. [PostgreSQL Database Schema & Dev Fallback](#4-postgresql-database-schema--dev-fallback)
5. [REST API Reference](#5-rest-api-reference)
6. [Socket.io Real-Time Protocol](#6-socketio-real-time-protocol)
7. [Multi-User WebRTC Video & Screen Sharing](#7-multi-user-webrtc-video--screen-sharing)
8. [Collaborative Whiteboard & Persisted Chat](#8-collaborative-whiteboard--persisted-chat)
9. [Encrypted File Sharing (AES-256-GCM)](#9-encrypted-file-sharing-aes-256-gcm)
10. [Gemini AI Bot (Server-Side Integration)](#10-gemini-ai-bot-server-side-integration)
11. [UI Design & Mobile App (Capacitor)](#11-ui-design--mobile-app-capacitor)
12. [Security & Encryption Model](#12-security--encryption-model)
13. [Environment Variables Reference](#13-environment-variables-reference)
14. [Pipelines, Scripts & Automated Testing](#14-pipelines-scripts--automated-testing)
15. [Local Setup & Troubleshooting](#15-local-setup--troubleshooting)
16. [Scaling Beyond the MVP](#16-scaling-beyond-the-mvp)

---

## 1. System Overview & Implementation Status

SyncRoom is a full-stack video conferencing, real-time collaboration, and AI-assisted communication app packaged for **web** (React + Vite) and **mobile** (Capacitor Android/iOS).

| Domain | Technologies | Key Capabilities |
| :--- | :--- | :--- |
| **Frontend** | React 19, Vite 6, React Router 7, Lucide Icons, HTML5 Canvas | Bright light theme, auth + rich profile forms, lobby, video grid, controls bar, whiteboard, encrypted file share, chat, AI Bot |
| **Backend** | Node.js, Express 4, Socket.io 4, PostgreSQL (`pg`), Zod | REST API (zero `501` stubs), JWT HttpOnly cookies, room membership checks, signaling & persistence relay, server-side Gemini proxy |
| **Media Streaming** | WebRTC (`RTCPeerConnection`, `getUserMedia`, `getDisplayMedia`), STUN/TURN | Multi-user video/audio mesh, ICE candidate buffering, mute/cam toggles, live screen-share track replacement |
| **AI Assistant** | Google Gemini REST API (`gemini-3.5-flash-lite`) | Server-side proxy using `x-goog-api-key` header, optional room chat context, rate limiting, starter prompt chips |
| **Security** | `bcryptjs`, `jsonwebtoken`, Helmet, CORS, rate limiting, DTLS-SRTP, Web Crypto (AES-256-GCM) | Cost-12 password hashing, authenticated sockets, server-blind file encryption, URL `#k=` fragment keys, path-traversal protection |
| **Mobile** | Capacitor (`@capacitor/core`, `@capacitor/android`, `@capacitor/ios`) | Native Android project (`com.syncroom.app`), WebRTC permissions, safe-area CSS, responsive full-width mobile drawer |
| **Pipelines & QA** | `node:test`, custom Node scripts, GitHub Actions CI | `npm run ci`, `npm run smoke:e2e`, `postgres:16` full-stack CI job |

### Current Feature Status

| Feature | Status | Files |
| :--- | :--- | :--- |
| Register, Login, Logout, Session (`/me`) | Complete | `server/src/routes/auth.routes.js`, `client/src/pages/AuthPage.jsx`, `useAuth.jsx` |
| Extended User Profiles (`fullName`, `profession`, `company`, `location`, `interests`, `bio`) | Complete | `auth.routes.js` (`PATCH /api/auth/profile`), `LobbyPage.jsx`, `schema.sql` |
| Rooms CRUD & Locked Room Access Control | Complete | `server/src/routes/rooms.routes.js`, `LobbyPage.jsx`, `RoomPage.jsx` |
| Multi-User Video Calling (WebRTC Mesh) | Complete | `client/src/hooks/useWebRTC.js`, `server/src/sockets/signaling.js` |
| Screen Sharing (`getDisplayMedia` + `replaceTrack`) | Complete | `client/src/hooks/useLocalMedia.js`, `RoomPage.jsx` |
| Collaborative Whiteboard (live sync + DB history + clear) | Complete | `client/src/components/Whiteboard.jsx`, `server/src/sockets/whiteboard.js` |
| Room Chat (live Socket.io + ack + DB history) | Complete | `client/src/components/ChatPanel.jsx`, `server/src/sockets/chatAndFiles.js` |
| Encrypted File Sharing (AES-256-GCM + SHA-256) | Complete | `client/src/services/crypto.js`, `FileSharePanel.jsx`, `server/src/routes/files.routes.js` |
| Server-Side Gemini AI Bot (`gemini-3.5-flash-lite`) | Complete | `server/src/routes/ai.routes.js`, `client/src/components/AiBotPanel.jsx` |
| Capacitor Android Project & Mobile UI | Complete (APK requires Android Studio/SDK) | `client/android/`, `client/capacitor.config.json`, `MOBILE_APP.md` |
| Dev-only In-Memory DB Fallback | Complete (auto-disabled in prod & when Postgres connects) | `server/src/db/memoryStore.js`, `database.js` |
| Automated Tests & GitHub Actions CI | Complete (`16/16` tests + `smoke:e2e`) | `server/test/`, `scripts/`, `.github/workflows/ci.yml` |

---

## 2. High-Level Architecture

SyncRoom separates **REST/signaling**, **peer-to-peer media**, and **AI requests**:

```mermaid
flowchart TB
    subgraph Clients["Web & Capacitor Mobile Clients"]
        A["Peer A\nReact + WebRTC + Web Crypto + Canvas"]
        B["Peer B\nReact + WebRTC + Web Crypto + Canvas"]
    end

    subgraph Backend["Node.js Server (:4000)"]
        API["Express REST API\n/api/auth, /api/rooms, /api/files, /api/ai"]
        WS["Socket.io Server\nsignaling, whiteboard, chat, file notify"]
    end

    DB[("PostgreSQL\n(or dev memoryStore fallback)")]
    STORE["Ciphertext Blob Storage\nserver/uploads/"]
    GEMINI["Google Gemini API\n(gemini-3.5-flash-lite)"]

    A <-->|"HTTP/JSON + HttpOnly JWT"| API
    B <-->|"HTTP/JSON + HttpOnly JWT"| API
    A <-->|"WebSocket (SDP, ICE, strokes, chat)"| WS
    B <-->|"WebSocket"| WS
    A <-->|"Direct DTLS-SRTP Media\n(Audio, Video, Screen)"| B
    API --> DB
    API --> STORE
    API -->|"x-goog-api-key header"| GEMINI
    WS --> DB
```

### Routing Between Frontend & Backend
- **Web dev:** `client/vite.config.js` proxies `/api` (HTTP) and `/socket.io` (WebSocket, `ws: true`) from `http://localhost:5173` to `http://localhost:4000`.
- **Native Capacitor app:** `client/src/services/api.js` detects `window.Capacitor.isNativePlatform()`. If `VITE_API_URL` is unset, Android emulators automatically target `http://10.0.2.2:4000`. For physical devices or production, set `VITE_API_URL` and `VITE_SOCKET_URL` in `client/.env`.
- **CORS:** `server/src/index.js` explicitly allows `CLIENT_ORIGIN`, `http://localhost`, `https://localhost`, and `capacitor://localhost` with `credentials: true`.

---

## 3. Complete Project Structure

### Root

| Path | Purpose |
| :--- | :--- |
| `package.json` | Root orchestration scripts (`install:all`, `dev`, `check:server`, `test:server`, `build:client`, `mobile:*`, `smoke:e2e`, `ci`) |
| `.github/workflows/ci.yml` | GitHub Actions CI (`server`, `client`, and `fullstack-postgres` E2E jobs) |
| `scripts/dev.mjs` | Zero-dependency dual-service runner with prefixed logs & clean shutdown |
| `scripts/check-server.mjs` | Runs `node --check` on every `.js` file under `server/src` and `server/test` |
| `scripts/smoke-test.mjs` | Live E2E check across health, auth, ICE servers, AI status, rooms, files, chat, and whiteboard |
| `.gitignore` | Excludes `.env*`, `node_modules/`, `dist/`, `build/`, `server/uploads/`, IDE files |
| `README.md` | Complete technical reference and setup guide |
| `MOBILE_APP.md` | Capacitor Android & iOS setup, LAN testing, and production checklist |
| `ROADMAP.md` | Original 7-step learning roadmap |

### Backend (`server/`)

| File | Responsibility |
| :--- | :--- |
| `server/package.json` | Dependencies (`express`, `socket.io`, `pg`, `bcryptjs`, `jsonwebtoken`, `helmet`, `cors`, `express-rate-limit`, `cookie-parser`, `dotenv`, `zod`) & scripts |
| `server/.env.example` | Template for `PORT`, `CLIENT_ORIGIN`, `JWT_SECRET`, `DATABASE_URL`, `STUN_URLS`, `MAX_FILE_SIZE_BYTES`, `GEMINI_API_KEY`, `GEMINI_MODEL` |
| `server/src/index.js` | `createApp()`, `createServerWithSockets()`, friendly `GET /` status page, `/api/health`, Helmet/CORS/rate limiting, PostgreSQL init + dev fallback |
| `server/src/config/env.js` | Loads `.env` and exports typed runtime config (`databaseUrl`, `geminiApiKey`, `geminiModel`, `stunUrls`, etc.) |
| `server/src/db/schema.sql` | Idempotent PostgreSQL DDL (`users` with profile columns & `ALTER TABLE` upgrades, `rooms`, `room_members`, `shared_files`, `messages`, `whiteboard_strokes`) |
| `server/src/db/database.js` | Shared `pg.Pool`, `query()`, `getClient()`, `initDb()`, `closeDb()`, `enableMemoryFallback()`, `getDbState()` |
| `server/src/db/memoryStore.js` | Dev-only in-memory SQL adapter mirroring all app tables & constraints |
| `server/src/middleware/auth.js` | Shared cookie constants/options, `requireAuth` (Express), `socketAuthMiddleware` (Socket.io) |
| `server/src/middleware/errorHandler.js` | `404` handler & centralized error handler |
| `server/src/routes/auth.routes.js` | `POST /register`, `POST /login`, `POST /logout`, `GET /me`, `PATCH /profile` |
| `server/src/routes/rooms.routes.js` | `GET /ice-servers`, `GET /`, `POST /`, `GET /:roomId`, `GET /:roomId/messages`, `GET /:roomId/whiteboard` |
| `server/src/routes/files.routes.js` | `GET /:roomId`, `POST /:roomId`, `GET /download/:id`, `DELETE /:id` |
| `server/src/routes/ai.routes.js` | `GET /status`, `POST /ask` (Gemini REST API proxy) |
| `server/src/sockets/events.js` | Single source of truth for Socket.io event names |
| `server/src/sockets/index.js` | Auth handshake, `activeRooms` map, locked-room verification on `room:join`, disconnect cleanup |
| `server/src/sockets/signaling.js` | Same-room-verified relay for `rtc:offer`, `rtc:answer`, `rtc:ice-candidate`, and `media:state` |
| `server/src/sockets/whiteboard.js` | Validates, persists, clears, and syncs whiteboard stroke segments |
| `server/src/sockets/chatAndFiles.js` | Persists and broadcasts chat messages (with ack callbacks) & relays `file:shared` notifications |
| `server/src/utils/crypto.js` | `randomId(bytes)` and `sha256Hex(buffer)` |
| `server/test/auth_and_rooms.test.js` | 11 integration tests for health, degraded `503`, register/login/logout, profile update, and rooms lifecycle |
| `server/test/ai_routes.test.js` | 5 integration tests for AI auth, unset-key `503`, validation `400`, header-only API key, and secret-safe `429` mapping |

### Frontend (`client/`)

| File | Responsibility |
| :--- | :--- |
| `client/package.json` | React 19, Vite 6, React Router 7, Lucide Icons, Socket.io client, Capacitor 9 packages & mobile scripts |
| `client/capacitor.config.json` | Capacitor native config (`com.syncroom.app`, `SyncRoom`, `webDir: "dist"`) |
| `client/android/` | Generated native Android project with WebRTC permissions in `AndroidManifest.xml` |
| `client/vite.config.js` | Dev server on `:5173` with HTTP + WS proxy to `:4000` |
| `client/index.html` | `viewport-fit=cover`, theme color, and mobile web app meta tags |
| `client/src/index.css` | Bright white/slate design system, responsive grids, chat/AI bubbles, tag pills, safe-area mobile layout |
| `client/src/App.jsx` | Routes: `/login`, `/register`, `/lobby` (protected), `/room/:roomId` (protected) |
| `client/src/constants/events.js` | Mirrors `server/src/sockets/events.js` |
| `client/src/services/api.js` | `API_BASE` resolver (web proxy vs. Capacitor Android emulator) + cookie-aware `apiRequest()` |
| `client/src/services/socket.js` | `createSocket()` factory (`autoConnect: false`, `withCredentials: true`) |
| `client/src/services/crypto.js` | Web Crypto **AES-256-GCM** helpers + URL `#k=` key management |
| `client/src/hooks/useAuth.jsx` | `AuthProvider` with `login`, `register`, `updateProfile`, `logout` |
| `client/src/hooks/useLocalMedia.js` | Camera/mic capture, toggles, `getDisplayMedia` screen sharing, ref-safe unmount cleanup |
| `client/src/hooks/useWebRTC.js` | Full multi-user `RTCPeerConnection` mesh, ICE server fetch, candidate buffering, `replaceVideoTrack` |
| `client/src/components/ProtectedRoute.jsx` | Auth guard redirecting unauthenticated users to `/login` |
| `client/src/components/VideoTile.jsx` | Renders local/remote `MediaStream`, user badge, mute indicator |
| `client/src/components/ControlsBar.jsx` | Mute, camera, screen share, Whiteboard, Files, Chat, AI Bot, Leave |
| `client/src/components/Whiteboard.jsx` | Pointer/touch drawing, DPR scaling, `ResizeObserver`, pen/eraser/color/size/clear, history load & live sync |
| `client/src/components/FileSharePanel.jsx` | AES-256-GCM encrypt/upload, download/decrypt, delete, invite link copy (`#k=`), live `file:shared` |
| `client/src/components/ChatPanel.jsx` | History fetch, live `chat:message` (deduped), ack errors, auto-scroll light bubbles |
| `client/src/components/AiBotPanel.jsx` | Gemini status banner, prompt chips, room-context toggle, conversation bubbles, clear button |
| `client/src/pages/AuthPage.jsx` | Login + extended 2-column Register form (with live interest tag preview) |
| `client/src/pages/LobbyPage.jsx` | Side-by-side Profile Card (inline editor) & Create/Join Room card |
| `client/src/pages/RoomPage.jsx` | Room metadata fetch, Socket.io lifecycle, video grid, side drawer, media-state sync |

---

## 4. PostgreSQL Database Schema & Dev Fallback

Defined in `server/src/db/schema.sql` and executed idempotently on server startup (`initDb()`).

```mermaid
erDiagram
    users ||--o{ rooms : "creates"
    users ||--o{ room_members : "joins"
    rooms ||--o{ room_members : "has"
    rooms ||--o{ messages : "stores"
    users ||--o{ messages : "sends"
    rooms ||--o{ whiteboard_strokes : "stores"
    rooms ||--o{ shared_files : "stores metadata for"
    users ||--o{ shared_files : "uploads"

    users {
        TEXT id PK
        TEXT username UK
        TEXT email UK
        TEXT password_hash
        TEXT full_name
        TEXT profession
        TEXT company
        TEXT location
        TEXT_ARRAY interests
        TEXT bio
        TIMESTAMPTZ created_at
    }

    rooms {
        TEXT id PK
        TEXT name
        TEXT created_by FK
        BOOLEAN is_locked
        TIMESTAMPTZ created_at
    }

    room_members {
        TEXT room_id PK,FK
        TEXT user_id PK,FK
        TEXT role
        TIMESTAMPTZ joined_at
    }

    messages {
        TEXT id PK
        TEXT room_id FK
        TEXT sender_id FK
        TEXT sender_username
        TEXT text
        TEXT ciphertext
        TEXT iv
        TIMESTAMPTZ created_at
    }

    whiteboard_strokes {
        BIGSERIAL id PK
        TEXT room_id FK
        JSONB stroke_json
        TIMESTAMPTZ created_at
    }

    shared_files {
        TEXT id PK
        TEXT room_id FK
        TEXT sender_id FK
        TEXT original_name
        TEXT mime_type
        BIGINT size_bytes
        TEXT iv_base64
        TEXT storage_key
        TEXT sha256_ciphertext
        TIMESTAMPTZ created_at
    }
```

### Automatic PostgreSQL vs. In-Memory Dev Fallback
- In **`NODE_ENV=production`**, the server exits immediately if PostgreSQL is unreachable.
- In **development**, if `DATABASE_URL` fails to connect (e.g., before local credentials are configured), `server/src/index.js` activates `memoryStore.js` so all features remain testable in RAM (resets on restart) and logs a clear warning.
- The moment `DATABASE_URL` connects, PostgreSQL is used automatically with zero code changes.

---

## 5. REST API Reference

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /` | Public | Friendly HTML status page (browsers) or JSON endpoint directory (API clients) |
| `GET /api/health` | Public | `{ status, service, database, timestamp }` |
| `POST /api/auth/register` | Public (rate-limited) | Creates user with optional profile fields, hashes password (bcrypt 12), sets `HttpOnly` JWT cookie |
| `POST /api/auth/login` | Public (rate-limited) | Timing-safe credential check, sets `HttpOnly` JWT cookie |
| `POST /api/auth/logout` | Public | Clears auth cookie |
| `GET /api/auth/me` | Required | Returns fresh user + profile from DB (rejects deleted users) |
| `PATCH /api/auth/profile` | Required | Updates `fullName`, `profession`, `company`, `location`, `interests`, `bio` |
| `GET /api/rooms/ice-servers` | Required | Returns STUN/TURN `iceServers` config |
| `GET /api/rooms` | Required | Lists rooms user created or joined |
| `POST /api/rooms` | Required | Transactional room creation (`rooms` + `room_members` owner) |
| `GET /api/rooms/:roomId` | Required | Returns room metadata; auto-joins unlocked rooms, blocks locked non-members (`403`) |
| `GET /api/rooms/:roomId/messages` | Required | Returns persisted room chat messages (chronological) |
| `GET /api/rooms/:roomId/whiteboard` | Required | Returns persisted room whiteboard stroke segments |
| `GET /api/files/:roomId` | Required | Lists encrypted file metadata for a room |
| `POST /api/files/:roomId` | Required | Stores base64 ciphertext blob to `server/uploads/` + metadata + SHA-256 checksum |
| `GET /api/files/download/:id` | Required | Streams ciphertext (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `X-File-Iv`, `X-File-Sha256`) |
| `DELETE /api/files/:id` | Required | Sender or room owner only; deletes metadata & blob |
| `GET /api/ai/status` | Required | `{ configured, model }` (never exposes key) |
| `POST /api/ai/ask` | Required (rate-limited) | Sends prompt (and optional room chat context) to Gemini API via `x-goog-api-key` header |

---

## 6. Socket.io Real-Time Protocol

All connections require a valid JWT cookie or `auth.token` via `socketAuthMiddleware`.

| Event | Direction | Payload | Notes |
| :--- | :--- | :--- | :--- |
| `room:join` | Client â†’ Server | `{ roomId }` | Checks locked-room membership; replies with `room:peers` |
| `room:peers` | Server â†’ Client | `{ roomId, peers }` | Existing peers (newcomer sends WebRTC offers to avoid glare) |
| `room:peer-joined` | Server â†’ Room | `{ roomId, socketId, user }` | Notifies existing peers |
| `room:leave` / `room:peer-left` | Bidirectional | `{ roomId, socketId? }` | Triggers peer connection cleanup |
| `rtc:offer` / `rtc:answer` / `rtc:ice-candidate` | Client â†” Target | `{ roomId, targetSocketId / fromSocketId, sdp / candidate }` | Server verifies both sockets are in the same `roomId` |
| `media:state` | Client â†’ Room | `{ roomId, micMuted, camOff, screenSharing }` | Requires room membership |
| `whiteboard:stroke` | Client â†’ Room | `{ roomId, stroke }` | Validated & persisted before broadcast |
| `whiteboard:clear` | Client â†’ Room | `{ roomId }` | Deletes persisted room strokes & broadcasts clear |
| `whiteboard:request-sync` / `whiteboard:sync` | Client â†” Server | `{ roomId } / { strokes }` | Loads persisted strokes for late joiners |
| `chat:message` | Client â†’ Room (+ ack) | `{ roomId, text \| ciphertext, iv }` | Persists message, broadcasts, returns `{ ok, message }` ack |
| `file:shared` | Client â†’ Room | `{ roomId, file }` | Notifies peers to refresh encrypted file list |
| `app:error` | Server â†’ Client | `{ message }` | Validation/access errors |

---

## 7. Multi-User WebRTC Video & Screen Sharing

```mermaid
sequenceDiagram
    participant B as New Peer (B)
    participant S as Socket.io Server
    participant A as Existing Peer (A)

    B->>S: room:join { roomId }
    S-->>B: room:peers [A]
    S-->>A: room:peer-joined (B)
    B->>S: rtc:offer { target: A, sdp }
    S->>A: rtc:offer { from: B, sdp }
    A->>S: rtc:answer { target: B, sdp }
    S->>B: rtc:answer { from: A, sdp }
    B-->>S: rtc:ice-candidate (buffered if needed)
    A-->>S: rtc:ice-candidate (buffered if needed)
    B<-->A: Direct DTLS-SRTP Audio / Video / Screen
```

- **Late track attachment:** If a peer joins before clicking *Enable Camera & Mic*, `useWebRTC` attaches tracks to existing peer connections once `localStream` arrives.
- **Screen sharing:** Uses `navigator.mediaDevices.getDisplayMedia({ video: { cursor: 'always' }, audio: false })` and `RTCRtpSender.replaceTrack()` so peers see your screen live. `screenTrack.onended` restores the camera track cleanly.
- **Ref-safe unmount cleanup:** `useLocalMedia` stores streams in refs and stops tracks only on unmount so toggling screen share never kills active camera/mic tracks.

---

## 8. Collaborative Whiteboard & Persisted Chat

- **Whiteboard (`Whiteboard.jsx`):** Uses pointer events (`setPointerCapture`) for mouse, trackpad, and touch; normalizes coordinates to `0..1`; scales cleanly by `window.devicePixelRatio` via `ResizeObserver`; persists every segment in `whiteboard_strokes`.
- **Chat (`ChatPanel.jsx`):** Fetches room history via `GET /api/rooms/:roomId/messages`, listens to live `chat:message` (deduped by ID), uses Socket.io acknowledgment callbacks for reliable error reporting, and auto-scrolls to the newest message.

---

## 9. Encrypted File Sharing (AES-256-GCM)

1. Opening a room loads or generates a 256-bit **AES-GCM** key stored strictly in the URL hash fragment (`#k=<base64>`) â€” browsers never transmit `#fragment` to the server.
2. When uploading, the browser encrypts the file bytes with a fresh random 12-byte IV (`encryptBytes()`).
3. The server validates payload size (`MAX_FILE_SIZE_BYTES`), computes SHA-256 of the ciphertext, saves the `.enc` blob in `server/uploads/` (path-traversal safe), and emits `file:shared`.
4. Recipients download the ciphertext and decrypt it locally inside the browser with `decryptBytes()`.
5. Use the **Copy Invite** button in the Files panel to share the full URL including `#k=`.

---

## 10. Gemini AI Bot (Server-Side Integration)

- **Endpoint:** `POST /api/ai/ask` (authenticated, rate-limited to `20 req/min`).
- **Model:** defaults to **`gemini-3.5-flash-lite`** (configurable via `GEMINI_MODEL`).
- **Security:** `GEMINI_API_KEY` stays strictly in `server/.env` and is passed via the **`x-goog-api-key` HTTP header** (never in query strings, logs, or client bundles).
- **Room context:** when *Include room chat context* is checked, the backend fetches the last 12 chat messages for that room (respecting locked-room permissions) so the bot can summarize discussions or draft action items.
- **Error mapping:** `401`/`403`, `429`, timeouts (`20s`), and empty responses return clean user-friendly messages without leaking secrets.

---

## 11. UI Design & Mobile App (Capacitor)

- **Light Theme:** Off-white canvas (`#f4f7fb`), pure white cards/drawers/controls (`#ffffff`), cool borders (`#dfe6f0`), slate typography (`#0f172a`), blue primary accent (`#2563eb`), and subtle elevation shadows.
- **Responsive Mobile Layout:** Safe-area inset padding (`env(safe-area-inset-*)`), `100dvh` room height, and full-width drawer overlay on viewports `â‰¤ 768px`.
- **Native Wrapper:** Capacitor `com.syncroom.app` with generated `client/android/` and WebRTC permissions configured in `AndroidManifest.xml`. See [`MOBILE_APP.md`](./MOBILE_APP.md) for Android Studio & iOS steps.

---

## 12. Security & Encryption Model

- **Passwords:** `bcryptjs` cost factor `12` with dummy hash compare on unknown emails.
- **Sessions:** `HttpOnly`, `SameSite=Lax`, `Secure` (in production) JWT cookies matched to token expiry.
- **SQL Injection:** Parameterized queries (`$1, $2, ...`) everywhere.
- **XSS / Header / Abuse Hardening:** `helmet`, strict CORS allowlist, `express-rate-limit` (stricter on `/api/auth` and `/api/ai`), `zod` input validation, `X-Content-Type-Options: nosniff`.
- **Authorization:** Every REST route and Socket.io signaling/join handler checks auth and locked-room access.
- **Transport & E2EE:** WebRTC mandates DTLS-SRTP; file sharing uses client-side AES-256-GCM with fresh random 12-byte IVs.
- **Secrets Hygiene:** `.env` files and `server/uploads/` are strictly excluded by `.gitignore`.

---

## 13. Environment Variables Reference

### `server/.env`

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | `production` enforces strict `JWT_SECRET`, `Secure` cookies, and exits if Postgres is unreachable |
| `PORT` | `4000` | Backend HTTP + Socket.io port |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed web origin |
| `JWT_SECRET` | dev fallback | Strong random secret (generate with `crypto.randomBytes(48).toString('hex')`) |
| `JWT_EXPIRES_IN` | `1d` | JWT lifetime |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/rtc_collab` | PostgreSQL connection string |
| `PG_SSL` | `false` | Set `true` for TLS cloud PostgreSQL |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | Comma-separated STUN URLs |
| `MAX_FILE_SIZE_BYTES` | `10485760` | Ciphertext upload cap (10 MB) |
| `GEMINI_API_KEY` | *(empty)* | Server-side Gemini API key from Google AI Studio |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID |

### `client/.env` (optional)

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `VITE_API_URL` | *(empty â€” uses Vite proxy / native default)* | Backend origin for physical devices or production |
| `VITE_SOCKET_URL` | *(empty â€” uses `VITE_API_URL` or proxy)* | Socket.io origin override |

---

## 14. Pipelines, Scripts & Automated Testing

### Root Commands (`rtc-collab-app/package.json`)

```bash
npm run install:all      # install server + client dependencies
npm run dev              # start backend + frontend together (scripts/dev.mjs)
npm run check:server     # node --check on all 18 backend JS files
npm run test:server      # run node:test integration suites (16 tests)
npm run build:client     # production Vite build
npm run ci               # check:server -> test:server -> build:client
npm run smoke:e2e        # live E2E test through Vite proxy -> backend -> Socket.io
npm run mobile:sync      # build web app + sync Capacitor platforms
npm run mobile:android   # build + sync + open Android Studio
npm run mobile:ios       # build + sync + open Xcode (macOS)
```

### GitHub Actions CI (`.github/workflows/ci.yml`)
1. **`server`:** installs backend deps, runs `check:server`, runs `npm test` (16 tests).
2. **`client`:** installs frontend deps, runs `vite build`.
3. **`fullstack-postgres`:** waits for `server` + `client`, starts a `postgres:16` service container, boots backend & Vite proxy, verifies `"database":"connected"`, and runs `npm run smoke:e2e`.

---

## 15. Local Setup & Troubleshooting

- **`28P01 password authentication failed for user "postgres"`:** Your `DATABASE_URL` password or port (`5432`, `5433`, `5434` if multiple Postgres versions are installed) doesn't match your local instance. Update `server/.env` and URL-encode special password characters (`@` â†’ `%40`).
- **`3D000 database "rtc_collab" does not exist`:** Run `createdb -U postgres -h localhost -p <PORT> rtc_collab` and restart the server.
- **In-memory dev mode resets users:** Normal while PostgreSQL is disconnected â€” once `DATABASE_URL` connects, `GET /api/health` shows `"database": "connected"` and all data persists across restarts.
- **Gemini `model is no longer available` error:** Update `GEMINI_MODEL` in `server/.env` (currently `gemini-3.5-flash-lite`) and restart the backend.
- **Camera/mic/Web Crypto errors:** Require `http://localhost` or `https://` in browsers, and `CAMERA`/`RECORD_AUDIO` permissions on mobile.
- **Android APK build:** Requires **Android Studio** + Android SDK (`ANDROID_HOME`) installed locally.

---

## 16. Scaling Beyond the MVP

1. **SFU for larger calls:** Replace P2P mesh with LiveKit, mediasoup, or Janus for 6+ participants, simulcast, and recording.
2. **TURN server:** Deploy `coturn` with short-lived REST credentials for strict NAT/mobile networks.
3. **Redis Adapter:** Back Socket.io's `activeRooms` with `@socket.io/redis-adapter` for horizontal scaling.
4. **Object Storage:** Move encrypted `.enc` blobs from `server/uploads/` to S3 / GCS / R2 with pre-signed URLs.
5. **Versioned DB Migrations & Observability:** Adopt `node-pg-migrate`/Drizzle/Prisma, structured logging (`pino`), and WebRTC `pc.getStats()` dashboards.
