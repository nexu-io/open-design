// Standalone packaging probe. Never prompt a provider or discover user extensions.
import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, relative, sep } from 'node:path';

export async function runPiSmoke(): Promise<void> {
  const { InMemoryCredentialStore, InMemoryModelsStore } = await import('@earendil-works/pi-ai');
  const {
    createAgentSession, DefaultResourceLoader, ModelRuntime, resizeImage, SessionManager, SettingsManager, VERSION,
  } = await import('@earendil-works/pi-coding-agent');
  assert.equal(VERSION, '1.10.0');

  const modules = await realpath(new URL('../../node_modules/', import.meta.url));
  const photon = await realpath(createRequire(import.meta.url).resolve('@silvia-odwyer/photon-node'));
  const asset = relative(modules, photon);
  assert.ok(!isAbsolute(asset) && asset.split(sep)[0] !== '..', 'Photon resolved outside app-server');

  // Exercise pi's loadPhoton() and WASM through a real 2x2 to 1x1 resize.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAHUlEQVR4AQESAO3/AP//////////AP//////////j4IP8W2eVPIAAAAASUVORK5CYII=',
    'base64',
  );
  const image = await resizeImage(png, 'image/png', { maxWidth: 1, maxHeight: 1 });
  assert.ok(image?.wasResized && image.width === 1 && image.height === 1, 'Pi Photon resize failed');

  const cwd = process.cwd();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  const settingsManager = SettingsManager.inMemory();
  const { session } = await createAgentSession({
    cwd,
    agentDir: cwd,
    modelRuntime,
    model: modelRuntime.getModels()[0],
    noTools: 'builtin',
    sessionManager: SessionManager.inMemory(cwd),
    settingsManager,
    resourceLoader: new DefaultResourceLoader({
      cwd, agentDir: cwd, settingsManager,
      noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    }),
  });
  try {
    assert.deepEqual(session.getActiveToolNames(), []);
    assert.ok(session.model);
  } finally {
    session.dispose();
  }
  console.log('Pi offline session OK');
}
