import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Manages local camera/microphone capture and screen sharing.
 *
 * Uses refs for unmount cleanup so toggling screen share never accidentally
 * stops active camera/microphone tracks.
 */
export function useLocalMedia() {
  const [localStream, setLocalStream] = useState(null);
  const [screenStream, setScreenStream] = useState(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [mediaError, setMediaError] = useState(null);

  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);

  useEffect(() => {
    localStreamRef.current = localStream;
  }, [localStream]);

  useEffect(() => {
    screenStreamRef.current = screenStream;
  }, [screenStream]);

  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError('Camera/microphone access is not supported in this browser.');
      return null;
    }

    try {
      setMediaError(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      setMicMuted(false);
      setCamOff(false);
      return stream;
    } catch (err) {
      setMediaError(err.message || 'Could not access camera/microphone.');
      return null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    setLocalStream(null);
  }, []);

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !micMuted;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
    return nextMuted;
  }, [micMuted]);

  const toggleCam = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextOff = !camOff;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = !nextOff;
    });
    setCamOff(nextOff);
    return nextOff;
  }, [camOff]);

  const stopScreenShare = useCallback((onTrackChange) => {
    const activeScreen = screenStreamRef.current;
    if (!activeScreen) return;
    activeScreen.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    screenStreamRef.current = null;
    setScreenStream(null);

    const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
    onTrackChange?.(camTrack);
  }, []);

  const toggleScreenShare = useCallback(
    async (onTrackChange) => {
      if (screenStreamRef.current) {
        stopScreenShare(onTrackChange);
        return false;
      }

      if (!navigator.mediaDevices?.getDisplayMedia) {
        setMediaError('Screen sharing is not supported in this browser.');
        return false;
      }

      try {
        setMediaError(null);
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: { cursor: 'always' },
          audio: false,
        });

        const screenTrack = displayStream.getVideoTracks()[0];
        if (!screenTrack) {
          displayStream.getTracks().forEach((t) => t.stop());
          setMediaError('No screen video track was returned.');
          return false;
        }

        screenTrack.onended = () => {
          stopScreenShare(onTrackChange);
        };

        screenStreamRef.current = displayStream;
        setScreenStream(displayStream);
        onTrackChange?.(screenTrack);
        return true;
      } catch (err) {
        // User cancelling the share picker shouldn't show a scary error.
        if (err.name === 'NotAllowedError' || err.name === 'AbortError') {
          setMediaError(null);
        } else {
          setMediaError(err.message || 'Could not start screen sharing.');
        }
        return false;
      }
    },
    [stopScreenShare]
  );

  // Stop media tracks only when the component unmounts.
  useEffect(() => {
    return () => {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
    };
  }, []);

  return {
    localStream,
    screenStream,
    micMuted,
    camOff,
    isScreenSharing: Boolean(screenStream),
    mediaError,
    setMediaError,
    startCamera,
    stopCamera,
    toggleMic,
    toggleCam,
    toggleScreenShare,
    stopScreenShare,
  };
}
