import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';
import { useLocalMedia } from '../hooks/useLocalMedia.js';
import { useWebRTC } from '../hooks/useWebRTC.js';
import { apiRequest } from '../services/api.js';
import { createSocket } from '../services/socket.js';
import { SOCKET_EVENTS } from '../constants/events.js';
import { VideoTile } from '../components/VideoTile.jsx';
import { ControlsBar } from '../components/ControlsBar.jsx';
import { Whiteboard } from '../components/Whiteboard.jsx';
import { FileSharePanel } from '../components/FileSharePanel.jsx';
import { ChatPanel } from '../components/ChatPanel.jsx';
import { AiBotPanel } from '../components/AiBotPanel.jsx';

export function RoomPage() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activePanel, setActivePanel] = useState('whiteboard');
  const [socketConnected, setSocketConnected] = useState(false);
  const [roomInfo, setRoomInfo] = useState(null);
  const [roomError, setRoomError] = useState('');

  const socket = useMemo(() => createSocket(), []);
  const {
    localStream,
    screenStream,
    micMuted,
    camOff,
    isScreenSharing,
    mediaError,
    startCamera,
    toggleMic,
    toggleCam,
    toggleScreenShare,
  } = useLocalMedia();

  const { remotePeers, replaceVideoTrack } = useWebRTC({
    socket,
    roomId,
    localStream,
  });

  // Fetch room metadata so the room name and access rules are enforced cleanly.
  useEffect(() => {
    if (!roomId) return;
    let active = true;
    setRoomError('');

    apiRequest(`/api/rooms/${encodeURIComponent(roomId)}`)
      .then((data) => {
        if (active) setRoomInfo(data.room);
      })
      .catch((err) => {
        if (active) setRoomError(err.message || 'Could not load room details.');
      });

    return () => {
      active = false;
    };
  }, [roomId]);

  useEffect(() => {
    socket.connect();

    const onConnect = () => {
      setSocketConnected(true);
      socket.emit(SOCKET_EVENTS.ROOM_JOIN, { roomId });
    };
    const onDisconnect = () => setSocketConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    return () => {
      socket.emit(SOCKET_EVENTS.ROOM_LEAVE, { roomId });
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.disconnect();
    };
  }, [socket, roomId]);

  function emitMediaState(overrides = {}) {
    socket.emit(SOCKET_EVENTS.MEDIA_STATE, {
      roomId,
      micMuted,
      camOff,
      screenSharing: isScreenSharing,
      ...overrides,
    });
  }

  function handleToggleMic() {
    const nextMuted = toggleMic();
    if (typeof nextMuted === 'boolean') {
      emitMediaState({ micMuted: nextMuted });
    }
  }

  function handleToggleCam() {
    const nextOff = toggleCam();
    if (typeof nextOff === 'boolean') {
      emitMediaState({ camOff: nextOff });
    }
  }

  async function handleToggleScreenShare() {
    const nextSharing = await toggleScreenShare(replaceVideoTrack);
    emitMediaState({ screenSharing: Boolean(nextSharing) });
  }

  function handleSelectPanel(panel) {
    setActivePanel((prev) => (prev === panel ? null : panel));
  }

  function handleLeave() {
    navigate('/lobby');
  }

  return (
    <div className="room-layout">
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <strong>EchoSpace</strong>
          <span className="muted">
            {roomInfo?.name ? `${roomInfo.name} (${roomId})` : `Room: ${roomId}`}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {!localStream && (
            <button type="button" className="btn btn-primary" onClick={startCamera}>
              Enable Camera &amp; Mic
            </button>
          )}
          <span className={`status-pill ${socketConnected ? 'online' : ''}`}>
            {socketConnected ? 'Connected' : 'Connecting...'}
          </span>
        </div>
      </header>

      <main className="room-main">
        <section className="stage">
          {roomError && <div className="error-banner">{roomError}</div>}
          {mediaError && <div className="error-banner">{mediaError}</div>}

          <div className="video-grid">
            <VideoTile
              stream={screenStream || localStream}
              label={`${user?.username || 'You'} ${isScreenSharing ? '(Screen)' : '(You)'}`}
              muted
              micMuted={micMuted}
            />
            {remotePeers.map((peer) => (
              <VideoTile
                key={peer.socketId}
                stream={peer.stream}
                label={peer.user?.username || 'Participant'}
              />
            ))}
          </div>
        </section>

        {activePanel && (
          <aside className="side-drawer">
            <div className="drawer-header">
              <span>
                {activePanel === 'whiteboard' && 'Collaborative Whiteboard'}
                {activePanel === 'files' && 'Encrypted Files'}
                {activePanel === 'chat' && 'Room Chat'}
                {activePanel === 'ai' && 'EchoSpace AI Bot'}
              </span>
              <button
                type="button"
                className="btn"
                style={{ padding: 6 }}
                onClick={() => setActivePanel(null)}
                aria-label="Close panel"
              >
                <X size={16} />
              </button>
            </div>
            <div className="drawer-body">
              {activePanel === 'whiteboard' && <Whiteboard socket={socket} roomId={roomId} />}
              {activePanel === 'files' && (
                <FileSharePanel socket={socket} roomId={roomId} currentUser={user} />
              )}
              {activePanel === 'chat' && (
                <ChatPanel
                  socket={socket}
                  roomId={roomId}
                  currentUser={user}
                  socketConnected={socketConnected}
                />
              )}
              {activePanel === 'ai' && <AiBotPanel roomId={roomId} />}
            </div>
          </aside>
        )}
      </main>

      <ControlsBar
        micMuted={micMuted}
        camOff={camOff}
        isScreenSharing={isScreenSharing}
        activePanel={activePanel}
        onToggleMic={handleToggleMic}
        onToggleCam={handleToggleCam}
        onToggleScreenShare={handleToggleScreenShare}
        onSelectPanel={handleSelectPanel}
        onLeave={handleLeave}
      />
    </div>
  );
}
