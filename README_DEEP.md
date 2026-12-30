# SyncRoom — Deep Technical Guide

This document explains how **SyncRoom** is architected, what every file does, how requests and real-time events flow through the system, and how each security and media layer works.

For quick setup commands, see [`README.md`](./README.md). For the build order, see [`ROADMAP.md`](./ROADMAP.md).

---

## Table of Contents

1. [System Overview & Current Status](#1-system-overview--current-status)
2. [High-Level Architecture](#2-high-level-architecture)
3. [Complete Project Structure](#3-complete-project-structure)
4. [PostgreSQL Database Schema](#4-postgresql-database-schema)
5. [REST API Reference](#5-rest-api-reference)
6. [Socket.io Real-Time Protocol](#6-socketio-real-time-protocol)
7. [How WebRTC Multi-User Video Works](#7-how-webrtc-multi-user-video-works)
8. [Screen Sharing Flow](#8-screen-sharing-flow)
9. [Collaborative Whiteboard Design](#9-collaborative-whiteboard-design)
10. [Security & Encryption Model](#10-security--encryption-model)
11. [Environment Variables Reference](#11-environment-variables-reference)
12. [Local Setup & Troubleshooting](#12-local-setup--troubleshooting)
13. [Scaling Beyond the MVP](#13-scaling-beyond-the-mvp)

---

## 1. System Overview & Current Status

SyncRoom is a **learning-focused full-stack scaffold** for a video conferencing and collaboration app covering four core domains:

| Domain | Technologies | What You Build |
| :--- | :--- | :--- |
| **Frontend** | React 19, Vite 6, React Router 7, Lucide Icons, HTML5 Canvas | Auth UI, lobby, video grid, controls bar, whiteboard, file & chat drawers |
| **Backend** | Node.js, Express 4, Socket.io 4, PostgreSQL (`pg`), Zod | REST API, JWT auth middleware, room membership, signaling & collaboration relay |
| **Media Streaming** | WebRTC (`RTCPeerConnection`, `getUserMedia`, `getDisplayMedia`), STUN/TURN | Multi-user video/audio mesh, mute/camera toggles, live track replacement for screen share |
| **Security** | `bcryptjs`, `jsonwebtoken` (HttpOnly cookies), Helmet, CORS, rate limiting, DTLS-SRTP, Web Crypto API (AES-256-GCM) | Password hashing, authenticated sockets, server-blind encrypted file sharing, E2EE chat |

### What Is Already Wired vs. What Is Left as Guided `TODO`s

| Area | Status | Notes |
| :--- | :--- | :--- |
| Express + Socket.io server boot, Helmet, CORS, rate limiter | Wired | Runs on `http://localhost:4000` |
| Health check (`GET /api/health`) | Wired | Returns `{ status, service, timestamp }` |
| PostgreSQL pool + idempotent `schema.sql` initialization | Wired | Requires valid `DATABASE_URL` in `server/.env` |
| Vite dev server + `/api` & `/socket.io` proxy | Wired | Runs on `http://localhost:5173` |
| React Router pages (`AuthPage`, `LobbyPage`, `RoomPage`) | Wired | Complete UI shell & dark studio styling |
| JWT verification middleware (`requireAuth`, `socketAuthMiddleware`) | Wired | Verifies HttpOnly cookie or Bearer token |
| Register / Login / Rooms / Files REST handlers | `TODO (Step 2 / 6)` | Return `501` until implemented |
| Local camera/mic capture (`useLocalMedia`) | Partially wired | `startCamera`, `toggleMic`, `toggleCam` wired; screen share is `TODO (Step 4)` |
| WebRTC peer mesh (`useWebRTC`) | `TODO (Step 3)` | Room join/leave cleanup wired; offer/answer/ICE handlers stubbed |
| Whiteboard canvas drawing & stroke sync | `TODO (Step 5)` | Toolbar & clear event wired; pointer drawing & sync stubbed |
| AES-256-GCM Web Crypto (`client/src/services/crypto.js`) | `TODO (Step 6 / 7)` | Function signatures and algorithm steps documented |
| Chat message subscription & encrypted file upload | `TODO (Step 6 / 7)` | Emit stubbed; listener, upload, and encryption to implement |

---

## 2. High-Level Architecture

SyncRoom separates **signaling/data** from **media streaming**:

```mermaid
flowchart TB
    subgraph Clients["Browsers (React 19 + Vite)"]
        A["Peer A\nWebRTC + Web Crypto + Canvas"]
        B["Peer B\nWebRTC + Web Crypto + Canvas"]
    end

    subgraph Backend["Node.js Server (:4000)"]
        API["Express REST API\n/api/auth, /api/rooms, /api/files"]
        WS["Socket.io Server\nsignaling, whiteboard, chat, file notify"]
    end

    DB[("PostgreSQL\nusers, rooms, room_members, shared_files")]
    STORE["Blob Storage\nserver/uploads/ (dev) or S3 (prod)"]

    A <-->|"HTTPS/JSON + HttpOnly JWT"| API
    B <-->|"HTTPS/JSON + HttpOnly JWT"| API
    A <-->|"WebSocket (SDP, ICE, strokes, ciphertext)"| WS
    B <-->|"WebSocket (SDP, ICE, strokes, ciphertext)"| WS
    A <-->|"Direct DTLS-SRTP\n(Audio, Video, Screen)"| B
    API --> DB
    API --> STORE
    WS --> DB
```

### Why Vite Proxies `/api` and `/socket.io`

In local dev, the frontend runs on `http://localhost:5173` and the backend runs on `http://localhost:4000`. `client/vite.config.js` proxies both HTTP (`/api`) and WebSocket (`/socket.io`, with `ws: true`) requests to port `4000`. This avoids cross-origin cookie headaches during development while keeping the same relative URLs you would use behind a reverse proxy (like Nginx or Caddy) in production.

---

## 3. Complete Project Structure

### Root

| File | Purpose |
| :--- | :--- |
| `.gitignore` | Excludes `node_modules/`, `dist/`, `.env*`, and `server/uploads/` |
| `README.md` | Short quick-start instructions and project map |
| `ROADMAP.md` | Ordered 7-step implementation plan with completion criteria |
| `README_DEEP.md` | This detailed technical guide |

### Backend (`server/`)

| File | Responsibility |
| :--- | :--- |
| `server/package.json` | Dependencies (`express`, `socket.io`, `pg`, `bcryptjs`, `jsonwebtoken`, `helmet`, `cors`, `express-rate-limit`, `cookie-parser`, `dotenv`, `zod`) and scripts (`dev` uses `node --watch`) |
| `server/.env.example` | Template for runtime config (`DATABASE_URL`, `JWT_SECRET`, `CLIENT_ORIGIN`, `STUN_URLS`, upload limit) |
| `server/src/index.js` | Boots Express, applies security middleware, mounts REST routes, attaches Socket.io, runs `initDb()`, and handles `SIGINT`/`SIGTERM` shutdown |
| `server/src/config/env.js` | Loads `.env` via `dotenv`, enforces `JWT_SECRET` in production, parses ports/limits/STUN URLs |
| `server/src/db/database.js` | Creates the shared `pg.Pool`, exports `query(text, params)`, runs `schema.sql` in `initDb()`, and exports `closeDb()` |
| `server/src/db/schema.sql` | Idempotent PostgreSQL DDL for tables and indexes |
| `server/src/middleware/auth.js` | `extractTokenFromRequest`, `requireAuth` (Express), and `socketAuthMiddleware` (Socket.io handshake) |
| `server/src/middleware/errorHandler.js` | `notFoundHandler` (`404`) and centralized `errorHandler` (hides stack/internal details in production) |
| `server/src/routes/auth.routes.js` | `/api/auth/register`, `/login`, `/logout`, `/me` |
| `server/src/routes/rooms.routes.js` | `/api/rooms/ice-servers` (wired), plus CRUD stubs protected by `requireAuth` |
| `server/src/routes/files.routes.js` | Protected upload/list/download stubs for encrypted file metadata & ciphertext |
| `server/src/sockets/events.js` | Single source of truth for all Socket.io event names |
| `server/src/sockets/index.js` | Auth middleware, in-memory `activeRooms` peer map, `room:join`/`room:leave`, disconnect cleanup |
| `server/src/sockets/signaling.js` | Relays `rtc:offer`, `rtc:answer`, `rtc:ice-candidate`, and `media:state` |
| `server/src/sockets/whiteboard.js` | Relays `whiteboard:stroke`, `whiteboard:clear`, `whiteboard:request-sync`, `whiteboard:sync` |
| `server/src/sockets/chatAndFiles.js` | Relays `chat:message` (plaintext or `{ ciphertext, iv }`) and `file:shared` notifications |
| `server/src/utils/crypto.js` | `randomId(bytes)` (`base64url` random IDs) and `sha256Hex(buffer)` for ciphertext integrity checks |

### Frontend (`client/`)

| File | Responsibility |
| :--- | :--- |
| `client/package.json` | React 19, React Router 7, Socket.io client, Lucide icons, Vite 6 |
| `client/.env.example` | Optional `VITE_API_URL` and `VITE_SOCKET_URL` overrides for split-origin deployments |
| `client/vite.config.js` | Dev server on port `5173` with HTTP + WebSocket proxy to `:4000` |
| `client/index.html` | HTML shell mounting `#root` |
| `client/src/main.jsx` | React root mount and global CSS import |
| `client/src/index.css` | Dark studio CSS design tokens, responsive grid, side drawer, whiteboard & control bar styles |
| `client/src/App.jsx` | Routes: `/login`, `/register`, `/lobby` (protected), `/room/:roomId` (protected) |
| `client/src/constants/events.js` | Mirrors `server/src/sockets/events.js` |
| `client/src/services/api.js` | `fetch` wrapper with `credentials: 'include'`, JSON serialization, normalized error objects |
| `client/src/services/socket.js` | `createSocket()` factory (`autoConnect: false`, `withCredentials: true`) |
| `client/src/services/crypto.js` | Web Crypto API AES-256-GCM stubs (`generateRoomKey`, `exportKeyToBase64`, `importKeyFromBase64`, `encryptBytes`, `decryptBytes`) |
| `client/src/hooks/useAuth.jsx` | `AuthProvider` and `useAuth()` hydrating session via `GET /api/auth/me` |
| `client/src/hooks/useLocalMedia.js` | Manages camera/mic `MediaStream`, mute/cam toggles, and screen share track replacement hook |
| `client/src/hooks/useWebRTC.js` | Manages `Map<socketId, RTCPeerConnection>`, remote peer streams, and `replaceVideoTrack` |
| `client/src/components/ProtectedRoute.jsx` | Shows loading state while checking session; redirects unauthenticated users to `/login` |
| `client/src/components/VideoTile.jsx` | Binds a `MediaStream` to `<video>`, renders user label & mute icon |
| `client/src/components/ControlsBar.jsx` | Mute, camera, screen share, panel toggles (Whiteboard/Files/Chat), Leave |
| `client/src/components/Whiteboard.jsx` | Pen/eraser/color/size/clear toolbar and `<canvas>` stub |
| `client/src/components/FileSharePanel.jsx` | File picker UI and encrypted upload `TODO` |
| `client/src/components/ChatPanel.jsx` | Message list & submit form wired to emit `chat:message` |
| `client/src/pages/AuthPage.jsx` | Shared Login / Register card |
| `client/src/pages/LobbyPage.jsx` | Create room / join room by ID / sign out |
| `client/src/pages/RoomPage.jsx` | Main call view combining topbar, video grid, side drawer, controls bar, and Socket.io lifecycle |

---

## 4. PostgreSQL Database Schema

Defined in `server/src/db/schema.sql` and executed automatically on server boot (`initDb()`).

```mermaid
erDiagram
    users ||--o{ rooms : "creates"
    users ||--o{ room_members : "joins"
    rooms ||--o{ room_members : "contains"
    rooms ||--o{ shared_files : "stores metadata for"
    users ||--o{ shared_files : "uploads"

    users {
        TEXT id PK
        TEXT username UK
        TEXT email UK
        TEXT password_hash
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

### Design Choices
- **Parameterized queries only:** Always pass user input via `$1, $2, ...` in `query(text, params)` to prevent SQL injection.
- **No plaintext secrets or files in DB:** `users` stores `password_hash` (bcrypt); `shared_files` stores ciphertext metadata (`iv_base64`, `storage_key`, `sha256_ciphertext`) — never raw file bytes or encryption keys.
- **Cascading deletes:** Deleting a user or room cleanly removes dependent rows via `ON DELETE CASCADE`.
- **Indexes:** Added on `rooms(created_by)`, `room_members(user_id)`, and `shared_files(room_id)` for fast dashboard/room lookups.
- **Migrations:** Startup `schema.sql` is great for learning; move to versioned migrations (e.g., `node-pg-migrate`, Drizzle, or Prisma) before production deploys.

---

## 5. REST API Reference

Base URL: `/api` (proxied from `:5173` to `:4000` in dev).

| Method & Path | Auth | Status | Description |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | Wired | Returns server health JSON |
| `POST /api/auth/register` | Public | `TODO (Step 2)` | Creates user (`{ username, email, password }`), hashes password, sets HttpOnly JWT cookie |
| `POST /api/auth/login` | Public | `TODO (Step 2)` | Verifies credentials (`{ email, password }`), sets HttpOnly JWT cookie |
| `POST /api/auth/logout` | Public | Wired | Clears `token` cookie |
| `GET /api/auth/me` | Required | Wired | Returns `{ user: { id, username, email } }` from verified JWT |
| `GET /api/rooms/ice-servers` | Required | Wired | Returns `{ iceServers: [{ urls: [...] }] }` (STUN now; short-lived TURN in prod) |
| `GET /api/rooms` | Required | `TODO (Step 2/3)` | Lists rooms for authenticated user |
| `POST /api/rooms` | Required | `TODO (Step 2/3)` | Creates room (`{ name }`) and adds creator to `room_members` |
| `GET /api/rooms/:roomId` | Required | `TODO (Step 2/3)` | Verifies access and returns room metadata |
| `GET /api/files/:roomId` | Required | `TODO (Step 6)` | Lists encrypted file metadata for a room |
| `POST /api/files/:roomId` | Required | `TODO (Step 6)` | Accepts encrypted ciphertext + IV + metadata (enforcing size limit) |

> When implementing Step 6, also add `GET /api/files/download/:id` (streams ciphertext back with `Content-Disposition: attachment`) and `DELETE /api/files/:id`.

---

## 6. Socket.io Real-Time Protocol

All connections pass through `socketAuthMiddleware` before joining any room. Event names live in `server/src/sockets/events.js` and `client/src/constants/events.js`.

| Event | Direction | Payload | Purpose |
| :--- | :--- | :--- | :--- |
| `room:join` | Client → Server | `{ roomId }` | Join a room |
| `room:peers` | Server → Joining Client | `{ roomId, peers: [{ socketId, user }] }` | Existing peers to send offers to |
| `room:peer-joined` | Server → Room | `{ roomId, socketId, user }` | Notifies existing peers |
| `room:leave` | Client → Server | `{ roomId }` | Leave room cleanly |
| `room:peer-left` | Server → Room | `{ roomId, socketId, user }` | Trigger peer connection cleanup |
| `rtc:offer` | Client ↔ Server ↔ Target | `{ roomId, targetSocketId / fromSocketId, sdp }` | SDP offer relay |
| `rtc:answer` | Client ↔ Server ↔ Target | `{ roomId, targetSocketId / fromSocketId, sdp }` | SDP answer relay |
| `rtc:ice-candidate` | Client ↔ Server ↔ Target | `{ roomId, targetSocketId / fromSocketId, candidate }` | ICE candidate trickle |
| `media:state` | Client → Room | `{ roomId, micMuted, camOff, screenSharing }` | UI status badges |
| `whiteboard:stroke` | Client → Room | `{ roomId, stroke }` | Normalized drawing segment |
| `whiteboard:clear` | Client → Room | `{ roomId }` | Clear shared canvas |
| `whiteboard:request-sync` | Client → Room | `{ roomId }` | Ask for current canvas state on join |
| `whiteboard:sync` | Client → Target | `{ targetSocketId, strokes }` | Send stroke history to newcomer |
| `chat:message` | Client → Room | `{ roomId, text \| ciphertext, iv }` | Broadcast chat (upgrade to E2EE in Step 7) |
| `file:shared` | Client → Room | `{ roomId, file }` | Notify peers to download & decrypt file |
| `app:error` | Server → Client | `{ message }` | Validation/auth errors |

---

## 7. How WebRTC Multi-User Video Works

WebRTC establishes direct peer-to-peer connections between browsers using a **signaling server** (Socket.io) only for introduction:

```mermaid
sequenceDiagram
    participant B as New Peer (B)
    participant S as Socket.io Signaling
    participant A as Existing Peer (A)

    B->>S: room:join { roomId }
    S-->>B: room:peers [A]
    S-->>A: room:peer-joined (B)
    Note over B: Creates RTCPeerConnection,<br/>attaches local tracks
    B->>S: rtc:offer { target: A, sdp }
    S->>A: rtc:offer { from: B, sdp }
    Note over A: setRemoteDescription(offer),<br/>createAnswer()
    A->>S: rtc:answer { target: B, sdp }
    S->>B: rtc:answer { from: A, sdp }
    B-->>S: rtc:ice-candidate
    S-->>A: rtc:ice-candidate
    A-->>S: rtc:ice-candidate
    S-->>B: rtc:ice-candidate
    B<-->A: Direct DTLS-SRTP Media Stream
```

### Important WebRTC Gotchas
1. **Who creates the offer?** Having the *newcomer* offer to every peer in `room:peers` avoids offer glare (two peers sending offers simultaneously).
2. **ICE candidate buffering:** Candidates can arrive before `setRemoteDescription()` resolves. Buffer them per peer and flush right after setting the remote description.
3. **STUN vs. TURN:** STUN discovers public IP/port behind normal NATs. Strict corporate/mobile NATs need a **TURN** relay server (e.g., `coturn`) with short-lived credentials.
4. **Mesh limit:** Each user uploads `N - 1` video streams. That works smoothly for ~2–6 participants; beyond that, switch to an SFU.

---

## 8. Screen Sharing Flow

Instead of tearing down and renegotiating every `RTCPeerConnection`, use **`RTCRtpSender.replaceTrack()`**:

1. Call `navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })`.
2. Grab `screenTrack = screenStream.getVideoTracks()[0]`.
3. Call `replaceVideoTrack(screenTrack)` inside `useWebRTC` — it finds each peer's video `RTCRtpSender` and swaps the track live.
4. Attach `screenTrack.onended` so clicking the browser's **"Stop sharing"** button automatically swaps back to `localStream.getVideoTracks()[0]`.
5. Emit `media:state` so peers update their tile labels/icons.

---

## 9. Collaborative Whiteboard Design

Recommended stroke format using **normalized coordinates (`0..1`)** so drawings match across laptops, tablets, and different window sizes:

```json
{
  "tool": "pen",
  "color": "#111827",
  "width": 3,
  "from": { "x": 0.12, "y": 0.34 },
  "to": { "x": 0.18, "y": 0.39 }
}
```

- Multiply coordinates by `canvas.width` and `canvas.height` when rendering.
- Draw locally immediately for zero perceived latency, then emit `whiteboard:stroke`.
- For late joiners, either store a bounded array of strokes per room on the server (or in Redis) or let an existing peer respond to `whiteboard:request-sync`.
- Handle device pixel ratio (`window.devicePixelRatio`) if you want razor-sharp lines on HiDPI displays.

---

## 10. Security & Encryption Model

| Threat / Layer | Protection in SyncRoom |
| :--- | :--- |
| **Password storage** | `bcryptjs` with cost factor `12` (`TODO` in Step 2); never return `password_hash` |
| **Session theft (XSS)** | Store JWT in `HttpOnly`, `SameSite=Lax`, `Secure` (in prod) cookie instead of `localStorage` |
| **Unauthenticated signaling** | `socketAuthMiddleware` verifies JWT during Socket.io handshake |
| **Room hijacking / IDOR** | Verify `room_members` in every REST endpoint and Socket.io handler (Steps 2–7) |
| **SQL injection** | Parameterized PostgreSQL queries (`$1, $2, ...`) only |
| **HTTP headers & abuse** | `helmet`, explicit `cors` origin, `express-rate-limit` (tighten auth route limits in Step 7) |
| **Input validation** | `zod` schemas on every request body and socket payload |
| **Media in transit** | WebRTC mandates **DTLS-SRTP** encryption for all audio/video/data channels |
| **Server-blind file sharing** | Browser encrypts bytes with **AES-256-GCM** + unique random 12-byte IV per file before upload; server stores ciphertext + SHA-256 checksum only |
| **Encryption key handling** | Share room key via URL `#fragment` (`#k=<base64>`) — browsers never send `#fragment` to servers — or exchange via ECDH P-256 |
| **True E2EE media (stretch)** | Use WebRTC Encoded Transform / Insertable Streams if using an SFU relay |

> **Never reuse an IV** with the same AES-GCM key. Always generate a fresh 12-byte IV via `crypto.getRandomValues(new Uint8Array(12))` for every file or message.

---

## 11. Environment Variables Reference

### `server/.env`

| Variable | Default | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | Set to `production` when deploying (enforces `JWT_SECRET`, `Secure` cookies, generic 500 errors) |
| `PORT` | `4000` | HTTP + Socket.io port |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed CORS origin for Express & Socket.io |
| `JWT_SECRET` | dev fallback | Strong random secret (generate with `crypto.randomBytes(48).toString('hex')`) |
| `JWT_EXPIRES_IN` | `1d` | JWT lifetime |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/rtc_collab` | PostgreSQL connection string |
| `PG_SSL` | `false` | Set `true` for managed cloud Postgres requiring TLS |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | Comma-separated STUN server URLs |
| `MAX_FILE_SIZE_BYTES` | `10485760` | Upload / Socket buffer cap (10 MB default) |

### `client/.env` (optional)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `VITE_API_URL` | *(empty — uses Vite proxy)* | Full API origin when deployed separately |
| `VITE_SOCKET_URL` | *(empty — uses Vite proxy)* | Full Socket.io origin when deployed separately |

---

## 12. Local Setup & Troubleshooting

### `28P01 password authentication failed for user "postgres"`
Your `DATABASE_URL` password doesn't match the PostgreSQL instance listening on that port.
- If multiple PostgreSQL versions are installed (e.g., 15, 17, 18 on ports `5432`, `5433`, `5434`), verify which port belongs to the instance whose password you know.
- Update `DATABASE_URL` directly in `server/.env` (never commit `.env`).

### `3D000 database "rtc_collab" does not exist`
Create it once using your matching port:
```powershell
createdb -U postgres -h localhost -p 5432 rtc_collab
```
Then restart the backend — `initDb()` automatically creates all tables and indexes.

### Camera/Mic Permission Errors
- Browsers only allow `getUserMedia` / `getDisplayMedia` on **`https://`** or **`http://localhost`**.
- When testing two participants on one machine, use two browser tabs (one incognito if testing separate logged-in accounts) — note that some OS camera drivers only allow one active capture process at a time if using two different browsers.

### Socket Shows "Signaling Offline"
Until Step 2 (login/JWT cookie) is implemented, `socketAuthMiddleware` intentionally rejects unauthenticated connections with `UNAUTHORIZED`.

---

## 13. Scaling Beyond the MVP

When you are ready to grow this past a portfolio/team MVP:

1. **SFU for larger rooms:** Replace the P2P mesh with LiveKit, mediasoup, or Janus for 6+ participants, adaptive bitrate (simulcast), and server-side recording.
2. **TURN server:** Deploy `coturn` with REST API ephemeral credentials for users behind strict firewalls/NAT.
3. **Redis Adapter for Socket.io:** Replace in-memory `activeRooms` with `@socket.io/redis-adapter` to run multiple Node.js instances behind a load balancer.
4. **Object Storage:** Move encrypted file blobs from `server/uploads/` to S3/GCS/R2 with pre-signed URLs.
5. **Database Migrations & Observability:** Add versioned migrations, structured logging (`pino`), and WebRTC stats collection (`pc.getStats()`).
