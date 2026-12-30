# SyncRoom — Real-Time Communication App (Scaffold)

A full-stack learning scaffold for building a secure multi-user video conferencing and collaboration app step by step.

## Stack

- **Frontend:** React 19 + Vite + React Router + Socket.io Client + WebRTC + Web Crypto API
- **Backend:** Node.js (`>= 20`) + Express + Socket.io + PostgreSQL (`pg`)
- **Security:** `bcryptjs`, `jsonwebtoken` (HttpOnly cookies), `helmet`, `cors`, `express-rate-limit`, `zod`, DTLS-SRTP (built into WebRTC), AES-256-GCM (Web Crypto TODOs)

## Architecture

```mermaid
flowchart LR
    A["Browser A (React + WebRTC)"] <-->|"Socket.io Signaling\n(SDP / ICE / Whiteboard / Chat)"| S["Node.js + Express + Socket.io"]
    B["Browser B (React + WebRTC)"] <-->|"Socket.io Signaling"| S
    A <-->|"DTLS-SRTP Media\n(Audio / Video / Screen)"| B
    S --> DB[("PostgreSQL")]
    S --> FS["Encrypted File Blobs"]
```

> **Note:** WebRTC uses a peer-to-peer mesh here, which is ideal for learning and small rooms (~2–6 users). For larger meetings, upgrade to an SFU (LiveKit, mediasoup, or Janus).

## Quick Start

### 1. Start PostgreSQL

Make sure PostgreSQL is running and create the `rtc_collab` database (or run it in Docker):

```bash
docker run --name rtc-postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=rtc_collab -p 5432:5432 -d postgres:16
```

### 2. Start the backend

```bash
cd server
copy .env.example .env
# Update DATABASE_URL and JWT_SECRET in .env
npm install
npm run dev
```

Verify it's running by opening `http://localhost:4000/api/health`.

### 3. Start the frontend (in a second terminal)

```bash
cd client
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` and `/socket.io` to `http://localhost:4000`.

## Project Map

```text
rtc-collab-app/
├── ROADMAP.md                      # 7 milestones to build every feature
├── server/
│   ├── .env.example
│   └── src/
│       ├── index.js                # Express + Socket.io entry point
│       ├── config/env.js           # Environment configuration
│       ├── db/
│       │   ├── database.js         # pg connection pool, query helper, startup init
│       │   └── schema.sql          # PostgreSQL tables & indexes
│       ├── middleware/auth.js      # JWT REST + Socket.io handshake middleware
│       ├── routes/                 # auth, rooms, and encrypted file endpoints
│       ├── sockets/                # events.js, signaling, whiteboard, chat/files
│       └── utils/crypto.js         # Random IDs & SHA-256 helper
└── client/
    ├── vite.config.js              # Dev proxy to backend
    └── src/
        ├── constants/events.js     # Mirrors server Socket.io event names
        ├── services/               # api.js, socket.js, crypto.js (AES-GCM TODOs)
        ├── hooks/                  # useAuth.jsx, useLocalMedia.js, useWebRTC.js
        ├── components/             # VideoTile, ControlsBar, Whiteboard, FileSharePanel, ChatPanel
        └── pages/                  # AuthPage, LobbyPage, RoomPage
```

### 4. Root pipeline commands (optional)

From the project root (`rtc-collab-app/`):

```bash
npm run install:all   # install server + client packages
npm run dev           # run backend + frontend together
npm run check:server  # syntax-check all backend JS files
npm run test:server   # run backend integration tests
npm run build:client  # production Vite build
npm run ci            # run check + tests + build in order
```

Automated CI is configured in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) (backend checks & tests, PostgreSQL 16 schema/boot smoke test, and Vite build).

## Build Order & Deep Docs

- Follow [`ROADMAP.md`](./ROADMAP.md) from **Step 1** to **Step 7** — every file has matching `TODO (Step N)` comments so you always know what to edit next.
- Read [`README_DEEP.md`](./README_DEEP.md) for the full architecture, database ERD, REST API & Socket.io contracts, WebRTC flow, security model, and troubleshooting guide.
