import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  PenTool,
  FolderLock,
  MessageSquare,
  Sparkles,
  PhoneOff,
} from 'lucide-react';

export function ControlsBar({
  micMuted,
  camOff,
  isScreenSharing,
  activePanel,
  onToggleMic,
  onToggleCam,
  onToggleScreenShare,
  onSelectPanel,
  onLeave,
}) {
  return (
    <footer className="controls-bar">
      <button
        type="button"
        className={`btn ${micMuted ? 'btn-danger' : ''}`}
        onClick={onToggleMic}
        title="Toggle microphone"
      >
        {micMuted ? <MicOff size={18} /> : <Mic size={18} />}
        <span>{micMuted ? 'Unmute' : 'Mute'}</span>
      </button>

      <button
        type="button"
        className={`btn ${camOff ? 'btn-danger' : ''}`}
        onClick={onToggleCam}
        title="Toggle camera"
      >
        {camOff ? <VideoOff size={18} /> : <Video size={18} />}
        <span>{camOff ? 'Start Video' : 'Stop Video'}</span>
      </button>

      <button
        type="button"
        className={`btn ${isScreenSharing ? 'btn-active' : ''}`}
        onClick={onToggleScreenShare}
        title="Share screen (Step 4)"
      >
        <MonitorUp size={18} />
        <span>{isScreenSharing ? 'Stop Share' : 'Share Screen'}</span>
      </button>

      <button
        type="button"
        className={`btn ${activePanel === 'whiteboard' ? 'btn-active' : ''}`}
        onClick={() => onSelectPanel('whiteboard')}
      >
        <PenTool size={18} />
        <span>Whiteboard</span>
      </button>

      <button
        type="button"
        className={`btn ${activePanel === 'files' ? 'btn-active' : ''}`}
        onClick={() => onSelectPanel('files')}
      >
        <FolderLock size={18} />
        <span>Files</span>
      </button>

      <button
        type="button"
        className={`btn ${activePanel === 'chat' ? 'btn-active' : ''}`}
        onClick={() => onSelectPanel('chat')}
      >
        <MessageSquare size={18} />
        <span>Chat</span>
      </button>

      <button
        type="button"
        className={`btn ${activePanel === 'ai' ? 'btn-active' : ''}`}
        onClick={() => onSelectPanel('ai')}
      >
        <Sparkles size={18} />
        <span>AI Bot</span>
      </button>

      <button type="button" className="btn btn-danger" onClick={onLeave}>
        <PhoneOff size={18} />
        <span>Leave</span>
      </button>
    </footer>
  );
}
