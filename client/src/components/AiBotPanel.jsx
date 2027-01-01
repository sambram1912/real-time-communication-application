import { useEffect, useRef, useState } from 'react';
import { Sparkles, Send, Trash2 } from 'lucide-react';
import { apiRequest } from '../services/api.js';

const STARTER_PROMPTS = [
  'Summarize our room chat',
  'Draft meeting action items',
  'Explain WebRTC in 3 bullets',
];

export function AiBotPanel({ roomId }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState({ configured: null, model: '' });
  const [includeRoomContext, setIncludeRoomContext] = useState(true);
  const [error, setError] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    let active = true;
    apiRequest('/api/ai/status')
      .then((data) => {
        if (active) setStatus({ configured: Boolean(data.configured), model: data.model || '' });
      })
      .catch(() => {
        if (active) setStatus({ configured: false, model: '' });
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, loading]);

  async function sendPrompt(text) {
    const prompt = text.trim();
    if (!prompt || loading) return;

    setError('');
    const historyForRequest = messages.slice(-10).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      text: m.text,
    }));

    const userMsg = { id: `u-${Date.now()}`, role: 'user', text: prompt };
    setMessages((prev) => [...prev, userMsg]);
    setDraft('');
    setLoading(true);

    try {
      const data = await apiRequest('/api/ai/ask', {
        method: 'POST',
        body: {
          prompt,
          roomId,
          includeRoomContext,
          history: historyForRequest,
        },
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.reply,
          usedRoomContext: data.usedRoomContext,
        },
      ]);
    } catch (err) {
      setError(err.message || 'AI request failed');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    sendPrompt(draft);
  }

  return (
    <div className="chat-panel">
      {status.configured === false && (
        <div className="info-banner">
          <strong>Setup needed:</strong> Add your <code>GEMINI_API_KEY</code> to{' '}
          <code>server/.env</code> and restart the backend to enable Gemini responses.
        </div>
      )}

      {error && <div className="error-banner">{error}</div>}

      <div className="ai-toolbar">
        <label className="ai-toggle">
          <input
            type="checkbox"
            checked={includeRoomContext}
            onChange={(e) => setIncludeRoomContext(e.target.checked)}
          />
          <span>Include room chat context</span>
        </label>
        {messages.length > 0 && (
          <button
            type="button"
            className="btn"
            style={{ padding: '4px 8px', fontSize: '0.78rem' }}
            onClick={() => {
              setMessages([]);
              setError('');
            }}
          >
            <Trash2 size={13} />
            Clear
          </button>
        )}
      </div>

      <div className="chat-list">
        {messages.length === 0 ? (
          <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <p className="muted" style={{ textAlign: 'center' }}>
              Ask EchoSpace AI anything{status.model ? ` (${status.model})` : ''}. Your API key stays
              safely on the server.
            </p>
            <div className="ai-chips">
              {STARTER_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  className="ai-chip"
                  onClick={() => sendPrompt(sample)}
                  disabled={loading}
                >
                  <Sparkles size={13} />
                  <span>{sample}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isOwn = msg.role === 'user';
            return (
              <div key={msg.id} className={`chat-bubble-row ${isOwn ? 'own' : ''}`}>
                <div className={`chat-bubble ${isOwn ? 'own' : 'ai'}`}>
                  <div className="chat-meta">
                    <span className="chat-sender">
                      {isOwn ? 'You' : 'EchoSpace AI'}
                    </span>
                    {!isOwn && msg.usedRoomContext && (
                      <span className="chat-time">Used chat context</span>
                    )}
                  </div>
                  <div className="chat-text">{msg.text}</div>
                </div>
              </div>
            );
          })
        )}

        {loading && (
          <div className="chat-bubble-row">
            <div className="chat-bubble ai">
              <div className="muted" style={{ fontSize: '0.85rem' }}>
                Thinking with Gemini...
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8 }}>
        <input
          className="input"
          placeholder="Ask Gemini AI a question..."
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={loading}
          maxLength={2000}
        />
        <button
          type="submit"
          className="btn btn-primary"
          aria-label="Ask AI bot"
          disabled={loading || !draft.trim()}
        >
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
