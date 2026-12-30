import { useCallback, useEffect, useState } from 'react';
import { Upload, Download, Trash2, ShieldCheck, Copy, Check } from 'lucide-react';
import { API_BASE, apiRequest } from '../services/api.js';
import {
  decryptBytes,
  encryptBytes,
  getOrCreateRoomKeyFromHash,
} from '../services/crypto.js';
import { SOCKET_EVENTS } from '../constants/events.js';

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * End-to-end encrypted file sharing panel connected to `/api/files/*`
 * and live Socket.io `file:shared` events.
 */
export function FileSharePanel({ socket, roomId, currentUser }) {
  const [files, setFiles] = useState([]);
  const [roomKey, setRoomKey] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const loadFiles = useCallback(async () => {
    if (!roomId) return;
    try {
      setError('');
      const data = await apiRequest(`/api/files/${encodeURIComponent(roomId)}`);
      setFiles(Array.isArray(data.files) ? data.files : []);
    } catch (err) {
      setError(err.message || 'Could not load shared files');
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    let active = true;
    getOrCreateRoomKeyFromHash()
      .then((key) => {
        if (active) setRoomKey(key);
      })
      .catch(() => {
        if (active) setError('Browser Web Crypto API is unavailable (requires localhost or HTTPS).');
      });
    loadFiles();

    return () => {
      active = false;
    };
  }, [loadFiles]);

  useEffect(() => {
    if (!socket || !roomId) return;

    const handleFileShared = ({ file }) => {
      if (!file?.id) return;
      setFiles((prev) => {
        if (prev.some((f) => f.id === file.id)) return prev;
        return [file, ...prev];
      });
    };

    socket.on(SOCKET_EVENTS.FILE_SHARED, handleFileShared);
    return () => {
      socket.off(SOCKET_EVENTS.FILE_SHARED, handleFileShared);
    };
  }, [socket, roomId]);

  async function handleFileSelect(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!roomKey) {
      setError('Encryption key is not ready yet.');
      return;
    }

    setError('');
    setUploading(true);
    try {
      const plainBuffer = await file.arrayBuffer();
      const { ciphertextBase64, ivBase64 } = await encryptBytes(plainBuffer, roomKey);

      const data = await apiRequest(`/api/files/${encodeURIComponent(roomId)}`, {
        method: 'POST',
        body: {
          originalName: file.name,
          mimeType: file.type || 'application/octet-stream',
          ivBase64,
          ciphertextBase64,
        },
      });

      const saved = data.file;
      setFiles((prev) => [saved, ...prev.filter((f) => f.id !== saved.id)]);
      socket?.emit(SOCKET_EVENTS.FILE_SHARED, { roomId, file: saved });
    } catch (err) {
      setError(err.message || 'Could not encrypt and upload file');
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(fileMeta) {
    if (!roomKey) {
      setError('Encryption key is missing. Open the full invite link including #k=.');
      return;
    }

    setError('');
    try {
      const res = await fetch(`${API_BASE}/api/files/download/${encodeURIComponent(fileMeta.id)}`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Download failed (${res.status})`);
      }
      const cipherBuffer = await res.arrayBuffer();
      const plainBuffer = await decryptBytes(cipherBuffer, fileMeta.ivBase64, roomKey);

      const blob = new Blob([plainBuffer], { type: fileMeta.mimeType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileMeta.originalName || 'download';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(
        err.name === 'OperationError'
          ? 'Could not decrypt this file — make sure your URL has the exact #k= key.'
          : err.message || 'Download failed'
      );
    }
  }

  async function handleDelete(fileId) {
    setError('');
    try {
      await apiRequest(`/api/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
    } catch (err) {
      setError(err.message || 'Could not delete file');
    }
  }

  async function handleCopyInvite() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Could not copy link automatically — copy the URL from your address bar.');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="info-banner" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          Files are encrypted with <strong>AES-256-GCM</strong> in your browser before upload. The
          key stays in the URL <code>#k=</code> fragment and is never sent to the server.
        </span>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div style={{ display: 'flex', gap: 8 }}>
        <label className={`btn btn-primary ${uploading ? 'disabled' : ''}`} style={{ flex: 1 }}>
          <Upload size={16} />
          <span>{uploading ? 'Encrypting & uploading...' : 'Encrypt & Share File'}</span>
          <input type="file" hidden onChange={handleFileSelect} disabled={uploading || !roomKey} />
        </label>
        <button
          type="button"
          className="btn"
          onClick={handleCopyInvite}
          title="Copy room invite link (includes decryption key)"
        >
          {copied ? <Check size={16} color="#16a34a" /> : <Copy size={16} />}
        </button>
      </div>

      {loading ? (
        <p className="muted" style={{ textAlign: 'center', marginTop: 12 }}>
          Loading files...
        </p>
      ) : files.length === 0 ? (
        <p className="muted" style={{ textAlign: 'center', marginTop: 12 }}>
          No encrypted files shared yet.
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {files.map((file) => {
            const canDelete = currentUser?.id && file.sender?.id === currentUser.id;
            return (
              <div
                key={file.id}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: '#f8fafc',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 500,
                      fontSize: '0.88rem',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {file.originalName}
                  </div>
                  <div className="muted" style={{ fontSize: '0.76rem' }}>
                    {formatBytes(file.sizeBytes)} · {file.sender?.username || 'Participant'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: 6 }}
                    onClick={() => handleDownload(file)}
                    title="Download & decrypt"
                  >
                    <Download size={15} />
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: 6 }}
                      onClick={() => handleDelete(file.id)}
                      title="Delete file"
                    >
                      <Trash2 size={15} color="#dc2626" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
