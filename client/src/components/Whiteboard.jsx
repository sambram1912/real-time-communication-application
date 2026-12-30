import { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { SOCKET_EVENTS } from '../constants/events.js';

const CANVAS_BG = '#ffffff';

/**
 * Collaborative HTML5 Canvas Whiteboard with persisted stroke history
 * and real-time Socket.io sync across room participants.
 */
export function Whiteboard({ socket, roomId }) {
  const canvasRef = useRef(null);
  const strokesRef = useRef([]);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef(null);

  const [color, setColor] = useState('#0f172a');
  const [brushSize, setBrushSize] = useState(3);
  const [tool, setTool] = useState('pen'); // 'pen' | 'eraser'
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const drawStrokeOnContext = useCallback((ctx, width, height, stroke) => {
    if (!stroke?.from || !stroke?.to) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = stroke.width || 3;
    ctx.strokeStyle = stroke.tool === 'eraser' ? CANVAS_BG : stroke.color || '#0f172a';
    ctx.beginPath();
    ctx.moveTo(stroke.from.x * width, stroke.from.y * height);
    ctx.lineTo(stroke.to.x * width, stroke.to.y * height);
    ctx.stroke();
    ctx.restore();
  }, []);

  const redrawAll = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(0, 0, rect.width, rect.height);

    for (const stroke of strokesRef.current) {
      drawStrokeOnContext(ctx, rect.width, rect.height, stroke);
    }
  }, [drawStrokeOnContext]);

  const appendStroke = useCallback(
    (stroke) => {
      strokesRef.current.push(stroke);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = window.devicePixelRatio || 1;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawStrokeOnContext(ctx, rect.width, rect.height, stroke);
    },
    [drawStrokeOnContext]
  );

  // Resize canvas cleanly while preserving drawings.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    redrawAll();
    const observer = new ResizeObserver(() => redrawAll());
    observer.observe(canvas);

    return () => observer.disconnect();
  }, [redrawAll]);

  // Load persisted strokes when opening the room.
  useEffect(() => {
    if (!roomId) return;
    let active = true;
    setLoading(true);
    setError('');

    apiRequest(`/api/rooms/${encodeURIComponent(roomId)}/whiteboard`)
      .then((data) => {
        if (!active) return;
        strokesRef.current = Array.isArray(data.strokes) ? data.strokes : [];
        redrawAll();
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || 'Could not load whiteboard data');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [roomId, redrawAll]);

  // Subscribe to real-time whiteboard updates from other peers.
  useEffect(() => {
    if (!socket || !roomId) return;

    const handleRemoteStroke = ({ stroke }) => {
      if (stroke) appendStroke(stroke);
    };

    const handleRemoteClear = () => {
      strokesRef.current = [];
      redrawAll();
    };

    const handleSync = ({ strokes }) => {
      if (Array.isArray(strokes)) {
        strokesRef.current = strokes;
        redrawAll();
      }
    };

    socket.on(SOCKET_EVENTS.WHITEBOARD_STROKE, handleRemoteStroke);
    socket.on(SOCKET_EVENTS.WHITEBOARD_CLEAR, handleRemoteClear);
    socket.on(SOCKET_EVENTS.WHITEBOARD_SYNC, handleSync);

    return () => {
      socket.off(SOCKET_EVENTS.WHITEBOARD_STROKE, handleRemoteStroke);
      socket.off(SOCKET_EVENTS.WHITEBOARD_CLEAR, handleRemoteClear);
      socket.off(SOCKET_EVENTS.WHITEBOARD_SYNC, handleSync);
    };
  }, [socket, roomId, appendStroke, redrawAll]);

  function getNormalizedPoint(event) {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  }

  function handlePointerDown(event) {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const point = getNormalizedPoint(event);
    isDrawingRef.current = true;
    lastPointRef.current = point;

    // Render single dot on tap/click.
    const dotStroke = {
      tool,
      color,
      width: tool === 'eraser' ? Math.max(brushSize * 2, 12) : brushSize,
      from: point,
      to: point,
    };
    appendStroke(dotStroke);
    socket?.emit(SOCKET_EVENTS.WHITEBOARD_STROKE, { roomId, stroke: dotStroke });
  }

  function handlePointerMove(event) {
    if (!isDrawingRef.current || !lastPointRef.current) return;
    const nextPoint = getNormalizedPoint(event);

    const stroke = {
      tool,
      color,
      width: tool === 'eraser' ? Math.max(brushSize * 2, 12) : brushSize,
      from: lastPointRef.current,
      to: nextPoint,
    };
    lastPointRef.current = nextPoint;

    appendStroke(stroke);
    socket?.emit(SOCKET_EVENTS.WHITEBOARD_STROKE, { roomId, stroke });
  }

  function endDrawing(event) {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPointRef.current = null;
    if (event?.pointerId !== undefined) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  }

  function handleClear() {
    strokesRef.current = [];
    redrawAll();
    socket?.emit(SOCKET_EVENTS.WHITEBOARD_CLEAR, { roomId });
  }

  return (
    <div className="whiteboard-wrap">
      {error && <div className="error-banner">{error}</div>}

      <div className="whiteboard-toolbar">
        <button
          type="button"
          className={`btn ${tool === 'pen' ? 'btn-active' : ''}`}
          style={{ padding: '7px 12px' }}
          onClick={() => setTool('pen')}
        >
          Pen
        </button>
        <button
          type="button"
          className={`btn ${tool === 'eraser' ? 'btn-active' : ''}`}
          style={{ padding: '7px 12px' }}
          onClick={() => setTool('eraser')}
        >
          Eraser
        </button>
        <input
          type="color"
          value={color}
          onChange={(e) => {
            setColor(e.target.value);
            setTool('pen');
          }}
          aria-label="Brush color"
          style={{
            width: 34,
            height: 32,
            borderRadius: 6,
            border: '1px solid var(--border)',
            background: '#fff',
            cursor: 'pointer',
          }}
        />
        <input
          type="range"
          min={1}
          max={20}
          value={brushSize}
          onChange={(e) => setBrushSize(Number(e.target.value))}
          aria-label="Brush size"
          style={{ width: 82 }}
        />
        <button
          type="button"
          className="btn"
          onClick={handleClear}
          style={{ marginLeft: 'auto', padding: '7px 10px' }}
          title="Clear board for everyone"
        >
          <Trash2 size={15} />
          Clear
        </button>
      </div>

      <canvas
        ref={canvasRef}
        className="whiteboard-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrawing}
        onPointerLeave={endDrawing}
        onPointerCancel={endDrawing}
      />

      <p className="muted" style={{ fontSize: '0.78rem' }}>
        {loading ? 'Loading saved board...' : 'Draw with mouse, trackpad, or touch — synced & saved.'}
      </p>
    </div>
  );
}
