import './style.css';
import { createRoot } from 'react-dom/client';
import { ModelAssetPreview } from '../../studio/src/motion/ModelAssetPreview.tsx';
import { companionKey, initialize, modelKey, type ModelInput } from './input.ts';

function connect(event: MessageEvent) {
  if (parent === window || event.source !== parent || event.origin === location.origin ||
      event.origin === 'null' || event.data !== 'game-model-v1' || event.ports.length !== 1) return;
  window.removeEventListener('message', connect);
  const [port] = event.ports;
  const fail = () => port.postMessage('error');
  const displayed = () => port.postMessage('displayed');
  window.addEventListener('error', fail);
  window.addEventListener('unhandledrejection', fail);
  let started = false;
  port.onmessage = async ({ data }: MessageEvent<ModelInput>) => {
    document.documentElement.dataset.theme = data.theme === 'paper' ? 'paper' : 'dark';
    if (started) return;
    started = true;
    initialize(data);
    const { path, animation, title } = data;
    const root = createRoot(document.querySelector('main')!, { onUncaughtError: fail });
    if (/\.glb$/i.test(path)) {
      root.render(<ModelAssetPreview src={modelKey} title={title || path} animation={animation} onSettled={displayed} />);
    } else {
      const { default: InterchangePreview } = await import('../../studio/src/motion/gameAssetPreview/InterchangePreview.tsx');
      root.render(<InterchangePreview path={path} url={modelKey} resolveFileUrl={companionKey} onSettled={displayed} />);
    }
  };
  port.postMessage('ready');
}

window.addEventListener('message', connect);
