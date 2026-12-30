import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { SOCKET_EVENTS } from '../constants/events.js';

function formatTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Room chat panel with persisted history loading and live Socket.io updates.
 */
export function ChatPanel({ socket, roomId, currentUser, socketConnected }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef(null);

  // Load saved message history when entering the room.
  useEffect(() => {
    if (!roomId) return;
    let active = true;
    setLoading(true);
    setError('');

    apiRequest(`/api/rooms/${encodeURIComponent(roomId)}/messages`)
      .then((data) => {
        if (active) setMessages(Array.isArray(data.messages) ? data.messages : []);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load chat history');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [roomId]);

  // Listen for live incoming messages (deduped by id).
  useEffect(() => {
    if (!socket || !roomId) return;

    const handleMessage = (incoming) => {
      if (!incoming || incoming.roomId !== roomId) return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === incoming.id)) return prev;
        return [...prev, incoming];
      });
    };

    socket.on(SOCKET_EVENTS.CHAT_MESSAGE, handleMessage);
    return () => {
      socket.off(SOCKET_EVENTS.CHAT_MESSAGE, handleMessage);
    };
  }, [socket, roomId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  function handleSubmit(e) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;

    if (!socket?.connected) {
      setError('Chat is offline. Waiting for signaling connection...');
      return;
    }

    setError('');
    setSending(true);

    socket.emit(SOCKET_EVENTS.CHAT_MESSAGE, { roomId, text: trimmed }, (ack) => {
      setSending(false);
      if (!ack?.ok) {
        setError(ack?.error || 'Failed to send message');
        return;
      }

      if (ack.message) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === ack.message.id)) return prev;
          return [...prev, ack.message];
        });
      }
      setDraft('');
    });
  }

  return (
    <div className="chat-panel">
      {error && <div className="error-banner">{error}</div>}

      <div className="chat-list">
        {loading ? (
          <p className="muted" style={{ textAlign: 'center', marginTop: 16 }}>
            Loading messages...
          </p>
        ) : messages.length === 0 ? (
          <p className="muted" style={{ textAlign: 'center', marginTop: 16 }}>
            No messages yet. Say hello!
          </p>
        ) : (
          messages.map((msg) => {
            const isOwn = currentUser?.id && msg.sender?.id === currentUser.id;
            return (
              <div key={msg.id} className={`chat-bubble-row ${isOwn ? 'own' : ''}`}>
                <div className={`chat-bubble ${isOwn ? 'own' : ''}`}>
                  <div className="chat-meta">
                    <span className="chat-sender">{isOwn ? 'You' : msg.sender?.username || 'User'}</span>
                    <span className="chat-time">{formatTime(msg.sentAt)}</span>
                  </div>
                  <div className="chat-text">{msg.text ?? '[Encrypted message]'}</div>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8 }}>
        <input
          className="input"
          placeholder={socketConnected ? 'Write a message...' : 'Connecting to chat...'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={sending}
          maxLength={2000}
        />
        <button
          type="submit"
          className="btn btn-primary"
          aria-label="Send message"
          disabled={sending || !draft.trim()}
        >
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
