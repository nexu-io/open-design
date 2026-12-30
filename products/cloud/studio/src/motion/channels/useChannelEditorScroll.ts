import { useEffect, useRef, useState } from 'react';

export function useChannelEditorScroll(enabled: boolean) {
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const [editorScrollSeq, setEditorScrollSeq] = useState(0);
  useEffect(() => {
    if (!enabled || editorScrollSeq === 0) return;
    const scroll = () => editorContainerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      const frame = window.requestAnimationFrame(scroll);
      return () => window.cancelAnimationFrame(frame);
    }
    scroll();
    return undefined;
  }, [enabled, editorScrollSeq]);
  return { editorContainerRef, setEditorScrollSeq };
}
