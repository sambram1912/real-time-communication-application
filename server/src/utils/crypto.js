import crypto from 'node:crypto';

/**
 * Generates a URL-safe random identifier (e.g., for tokens or storage keys).
 */
export function randomId(bytes = 16) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/**
 * Computes SHA-256 hex digest of a Buffer (e.g., verify encrypted file integrity).
 */
export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Security Note on End-to-End Encryption (E2EE):
 * - Media streams in WebRTC are ALWAYS encrypted in transit via DTLS-SRTP.
 * - For TRUE E2EE (where even a relay/SFU cannot read media), use WebRTC
 *   Encoded Transform / Insertable Streams on the client (Step 7).
 * - For files and chat, encrypt with AES-256-GCM in the browser using
 *   `client/src/services/crypto.js` so the server only stores ciphertext + IV.
 */
