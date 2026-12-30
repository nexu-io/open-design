import { useCallback, useEffect, useRef, type PointerEvent, type ReactNode } from 'react';

const MAX_TILT_DEG = 12;
const EASE = 0.12;
const SETTLED = 0.002;
const REST = { x: 0.5, y: 0.35, hover: 0 };

/**
 * Thin-film hologram surface that tilts toward a mouse or pen. The foil sits below
 * the content, so links and buttons stay readable and keep their own pointer events.
 * Frames are only requested while the card is moving.
 */
export function HtmlHoloCard({
  className = '',
  justCopied = false,
  children,
}: {
  className?: string;
  justCopied?: boolean;
  children: ReactNode;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef(0);
  const current = useRef({ ...REST });
  const target = useRef({ ...REST });

  const animate = useCallback(() => {
    if (rafRef.current) return;
    const step = () => {
      const now = current.current;
      const to = target.current;
      let moving = false;
      for (const key of ['x', 'y', 'hover'] as const) {
        const delta = to[key] - now[key];
        if (Math.abs(delta) > SETTLED) {
          now[key] += delta * EASE;
          moving = true;
        } else {
          now[key] = to[key];
        }
      }
      const style = cardRef.current?.style;
      if (style) {
        const tiltY = (now.x - 0.5) * 2 * MAX_TILT_DEG * now.hover;
        const tiltX = -(now.y - 0.5) * 2 * MAX_TILT_DEG * now.hover;
        // No transform at rest keeps text on the pixel grid.
        style.transform = now.hover === 0 ? '' : `rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg)`;
        style.setProperty('--holo-x', `${(now.x * 100).toFixed(2)}%`);
        style.setProperty('--holo-y', `${(now.y * 100).toFixed(2)}%`);
        style.setProperty('--holo-angle', `${(tiltY * 6).toFixed(2)}deg`);
        style.setProperty('--holo-streak', `${(tiltY * 4).toFixed(2)}%`);
        style.setProperty('--holo-hover', now.hover.toFixed(3));
      }
      rafRef.current = moving ? requestAnimationFrame(step) : 0;
    };
    rafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  }, []);

  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // Measure the untransformed stage so the tilt cannot feed back into itself.
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    target.current = {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
      hover: 1,
    };
    animate();
  };

  const handleLeave = () => {
    target.current = { ...REST };
    animate();
  };

  return (
    <div className="om-html-holo-stage" onPointerMove={handleMove} onPointerLeave={handleLeave} onPointerCancel={handleLeave}>
      <div ref={cardRef} className={`om-html-holo-card ${className}`} data-just-copied={justCopied || undefined}>
        <div className="om-html-holo-foil" aria-hidden="true">
          <span className="om-html-holo-film" />
          <span className="om-html-holo-iris" />
          <span className="om-html-holo-lines" />
          <span className="om-html-holo-streak" />
          <span className="om-html-holo-glare" />
        </div>
        {children}
      </div>
    </div>
  );
}
