import { visibleInterval } from '@/utils/visibleInterval';
import { useEffect, useState } from 'react';

export function sourceClock(sec: number) {
  const t = Math.max(0, Math.round(sec));
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

export function ElapsedTime({ since }: { since?: number }) {
  const [mounted] = useState(Date.now);
  const [now, setNow] = useState(mounted);
  useEffect(() => visibleInterval(() => setNow(Date.now()), 1000), []);
  return <span role="timer" aria-live="off"> {sourceClock(Math.floor((now - (since || mounted)) / 1000))}</span>;
}
