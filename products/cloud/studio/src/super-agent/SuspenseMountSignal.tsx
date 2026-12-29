import { useEffect, useRef } from 'react';

export function SuspenseMountSignal({ onMount }: { onMount: () => void }) {
  const onMountRef = useRef(onMount);
  onMountRef.current = onMount;
  useEffect(() => {
    onMountRef.current();
  }, []);
  return null;
}
