import { useLayoutEffect, useState } from 'react';
import { getHost, titleBar } from '../../host';

type Overlay = EventTarget & { visible: boolean; getTitlebarAreaRect(): DOMRect };

function overlay() {
  return (navigator as Navigator & { windowControlsOverlay?: Overlay }).windowControlsOverlay;
}

function measure() {
  const host = getHost();
  if (!host.available(titleBar)) return;
  const insets = host.insets;
  const controls = overlay();
  if (insets?.paddingRight && controls?.visible) {
    const rect = controls.getTitlebarAreaRect();
    if (rect.width > 0) return {
      paddingRight: Math.max(0, Math.ceil(window.innerWidth - rect.right)),
      minHeight: Math.max(insets.minHeight ?? 0, Math.ceil(rect.bottom)),
    };
  }
  return insets;
}

export function useWindowInsets() {
  const [insets, setInsets] = useState(measure);
  useLayoutEffect(() => {
    if (!getHost().available(titleBar)) return;
    const controls = overlay();
    const update = () => setInsets(measure());
    controls?.addEventListener('geometrychange', update);
    window.addEventListener('resize', update);
    update();
    return () => {
      controls?.removeEventListener('geometrychange', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return insets;
}
