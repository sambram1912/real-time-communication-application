import { useEffect, useRef } from 'react';
import { MicOff, User } from 'lucide-react';

export function VideoTile({ stream, label, muted = false, micMuted = false }) {
  const videoRef = useRef(null);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="video-tile">
      {stream ? (
        <video ref={videoRef} autoPlay playsInline muted={muted} />
      ) : (
        <div style={{ textAlign: 'center' }} className="muted">
          <User size={36} style={{ marginBottom: 8 }} />
          <div>Camera inactive</div>
        </div>
      )}
      <div className="badge">
        {micMuted && <MicOff size={13} color="#dc2626" />}
        <span>{label}</span>
      </div>
    </div>
  );
}
