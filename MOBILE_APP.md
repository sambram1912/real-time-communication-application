# SyncRoom Mobile App Guide (Capacitor — Android & iOS)

SyncRoom is wrapped with **Capacitor** (`com.syncroom.app`), reusing the React + Vite frontend (`client/dist/`) inside a native mobile WebView.

## What Is Already Configured
- `client/capacitor.config.json` — app ID `com.syncroom.app`, app name `SyncRoom`, `webDir: "dist"`
- `client/android/` — native Android project generated and synced
- `client/android/app/src/main/AndroidManifest.xml` — WebRTC permissions (`INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`)
- `client/src/services/api.js` & `socket.js` — automatically defaults to `http://10.0.2.2:4000` inside the Android emulator when `VITE_API_URL` is unset
- `server/src/index.js` — CORS allows `http://localhost`, `https://localhost`, and `capacitor://localhost`
- `client/src/index.css` & `index.html` — `viewport-fit=cover`, safe-area inset padding, and mobile full-width drawer layout

---

## Android Setup (Windows / macOS / Linux)

1. Install **Android Studio** (includes the Android SDK, emulator, and build tools).
   - Set `ANDROID_HOME` to your SDK path (typically `%LOCALAPPDATA%\Android\Sdk` on Windows).
2. Keep the backend server running (`npm run dev:server`).
3. Sync web assets and open the project in Android Studio:
   ```powershell
   npm run mobile:android
   ```
4. Wait for Gradle sync to finish, then click **Run** on an emulator or USB-connected Android phone.

### Testing on a Physical Phone
An emulator reaches your PC via `10.0.2.2:4000`. A physical phone must use your PC's LAN IP (or deployed HTTPS URL):
1. Create `client/.env`:
   ```env
   VITE_API_URL=http://YOUR_PC_LAN_IP:4000
   VITE_SOCKET_URL=http://YOUR_PC_LAN_IP:4000
   ```
2. Rebuild and re-sync:
   ```powershell
   npm run mobile:sync
   ```
3. Run again from Android Studio.

---

## iOS Setup (macOS + Xcode required)

`@capacitor/ios` is already installed in `client/package.json`. On a Mac with Xcode:
```bash
cd client
npx cap add ios
npm run mobile:ios
```
In Xcode, open `Info.plist` and add:
- `NSCameraUsageDescription` — "SyncRoom uses your camera for video calls."
- `NSMicrophoneUsageDescription` — "SyncRoom uses your microphone for voice calls."

---

## Production Security Checklist
Before publishing to the Play Store or App Store:
1. Deploy the backend over **HTTPS** and set `VITE_API_URL` / `VITE_SOCKET_URL` to your HTTPS URL.
2. Remove `"cleartext": true`, `"androidScheme": "http"`, and `"allowMixedContent": true` from `client/capacitor.config.json`.
3. Set `NODE_ENV=production`, a strong `JWT_SECRET`, and a real PostgreSQL `DATABASE_URL` on the backend.
4. For reliable cross-network WebRTC calls on mobile data, configure a **TURN** server (e.g., `coturn`).
