import { useCallback, useEffect, useRef } from 'react';

function stop(stream: MediaStream | null) {
  stream?.getTracks().forEach(track => track.stop());
}

// A native permission prompt can outlive the companion. Own the tracks as
// soon as permission resolves, including while the video element is loading.
export function useVoiceMedia() {
  const streamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const active = useRef(true);
  const micRequest = useRef(0);
  const displayRequest = useRef(0);
  const stopAudio = useCallback(() => {
    micRequest.current++;
    stop(streamRef.current);
    streamRef.current = null;
  }, []);
  const stopScreen = useCallback(() => {
    displayRequest.current++;
    stop(screenStreamRef.current);
    screenStreamRef.current = null;
    if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
    screenVideoRef.current = null;
  }, []);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      stopScreen();
      stopAudio();
    };
  }, [stopScreen, stopAudio]);

  const capture = useCallback(async (display = false) => {
    if (!active.current) return null;
    const requests = display ? displayRequest : micRequest;
    const request = ++requests.current;
    const stream = display ? await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 5 } },
      audio: false,
      preferCurrentTab: true,
    } as DisplayMediaStreamOptions) : await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (!active.current || request !== requests.current) {
      stop(stream);
      return null;
    }
    const ref = display ? screenStreamRef : streamRef;
    stop(ref.current);
    ref.current = stream;
    return stream;
  }, []);
  return { capture, stopScreen, screenStreamRef, screenVideoRef, stopAudio };
}
