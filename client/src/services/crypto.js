/**
 * Client-side Web Crypto helpers for End-to-End Encryption (AES-256-GCM).
 *
 * Raw room keys live only in the browser URL hash fragment (`#k=<base64>`) —
 * browsers never send the `#fragment` to the server, so the backend only stores
 * ciphertext bytes + IV metadata.
 */

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function generateRoomKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function exportKeyToBase64(cryptoKey) {
  const raw = await crypto.subtle.exportKey('raw', cryptoKey);
  return bytesToBase64(new Uint8Array(raw));
}

export async function importKeyFromBase64(base64Key) {
  const raw = base64ToBytes(base64Key);
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

/**
 * Reads the room key from `#k=<base64url>` in the URL fragment, or generates
 * and writes a new one into the URL hash without reloading the page.
 */
export async function getOrCreateRoomKeyFromHash() {
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const existing = params.get('k');
  if (existing) {
    try {
      return await importKeyFromBase64(existing);
    } catch {
      // Fall through to generate a fresh key if the fragment was malformed.
    }
  }

  const key = await generateRoomKey();
  const base64 = await exportKeyToBase64(key);
  params.set('k', base64);
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${params.toString()}`);
  return key;
}

export async function encryptBytes(plainBuffer, cryptoKey) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, plainBuffer);
  return {
    ciphertextBase64: bytesToBase64(new Uint8Array(ciphertext)),
    ivBase64: bytesToBase64(iv),
  };
}

export async function decryptBytes(cipherBuffer, ivBase64, cryptoKey) {
  const iv = base64ToBytes(ivBase64);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, cryptoKey, cipherBuffer);
}
