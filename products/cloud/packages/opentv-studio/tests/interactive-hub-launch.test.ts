import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Exercise the web entry points with the same aliases as the Studio build.
const src = fileURLToPath(new URL('../web/src/', import.meta.url));
const bundle = await build({
  stdin: { resolveDir: src, contents: `
    export { initializeStore, useAppStore as store } from './store/useAppStore';
    export { api } from './api/client';
    export { switchWorkspace } from './api/cloud';
    export { launchCloudPrompt } from './components/home/cloudLaunch';
    export * from './components/modals/ProviderSetupModal';
  ` },
  tsconfig: src + '../tsconfig.json', bundle: true, write: false, format: 'esm',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
  loader: { '.css': 'empty', '.svg': 'empty' }, footer: { js: '//# sourceURL=interactive-hub-test.mjs' },
});
const { api, store, initializeStore, switchWorkspace, launchCloudPrompt, prepareHomeLaunch } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const files = [new File(['opening'], 'opening.txt'), new File(['ending'], 'ending.md')];
const frame = Object.assign(new EventTarget(), {
  location: new URL('http://localhost/?embed=studio'), self: {}, top: {}, parent: { postMessage(_message: unknown) {} },
  setTimeout, clearTimeout,
});
let mount: ReturnType<typeof initializeStore>;
before(() => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: frame });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { style: {}, setAttribute() {} } } });
  mount = initializeStore({ get: () => null, set() {} });
});
after(() => {
  mount?.dispose();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'document');
});

it('never creates a blank project or clears a draft on missing workspace, host, rejected ACK or workspace switch', async () => {
  let clear = 0;
  let creates = 0;
  const errors: string[] = [];
  const launch = () => launchCloudPrompt({
    prompt: '改编', files, intent: 'interactive_drama', aspectRatio: '16:9', aspectRatioSource: 'explicit',
    createProject: async () => { creates++; }, onSuccess: () => clear++, onError: (error: string) => errors.push(error),
    fallbackError: 'unavailable', setCreating() {},
  });
  switchWorkspace('');
  await launch();
  switchWorkspace('first');
  frame.top = frame.self;
  await launch();
  frame.top = frame.parent;
  for (const outcome of ['rejected', 'switched', 'accepted']) {
    frame.parent.postMessage = (message) => {
      assert.equal(message.intent, 'interactive_drama');
      assert.equal(message.aspectRatioSource, 'explicit');
      assert.deepEqual(message.files, files);
      if (outcome === 'switched') switchWorkspace('second');
      frame.dispatchEvent(Object.assign(new Event('message'), {
        source: frame.parent, origin: frame.location.origin,
        data: { type: 'opentv:super-agent-ack', handoffId: message.handoffId, ok: outcome !== 'rejected', error: 'upload failed' },
      }));
    };
    await launch();
    assert.equal(clear, outcome === 'accepted' ? 1 : 0);
  }
  assert.equal(creates, 0);
  assert.deepEqual(errors, ['unavailable', 'unavailable', 'upload failed', 'upload failed']);
});

it('opens local interactive projects with attachments and refreshes only the active project', async () => {
  switchWorkspace();
  const turns = [];
  api.createProject = async input => ({ project: { ...input, id: 'p', activeCanvasId: 'c', canvases: [{ id: 'c' }] }, canvas: { id: 'c' } });
  api.uploadAsset = async (_, file) => ({ name: file.name });
  store.setState({
    loadSessions: async () => {}, refreshProjectAssets: async () => {},
    startAgentTurn: async (_, __, draft) => { turns.push(draft); return true; },
  });
  await store.getState().createProject({ name: 'test', intent: 'interactive_drama', launchAgent: true, initialFiles: files });
  assert.equal(store.getState().viewMode, 'interactive');
  assert.match(turns[0].content, /互动影游|interactive drama/i);
  assert.deepEqual(turns[0].attachments, files.map(file => ({ name: file.name })));
  store.getState().handleAppEvent({ type: 'agent:done', projectId: 'other', sessionId: 's' });
  assert.equal(store.getState().interactiveSyncSeq, 0);
  store.getState().handleAppEvent({ type: 'agent:done', projectId: 'p', sessionId: 's' });
  assert.equal(store.getState().interactiveSyncSeq, 1);
});

it('resumes provider setup in landscape and retries only unfinished uploads', async () => {
  let creates = 0;
  let retry;
  const uploaded = [];
  const pending = { kind: 'home-launch', intent: 'interactive_drama', aspectRatio: '16:9', draft: { content: '改编剧本' }, files };
  api.uploadAsset = async (_, file) => {
    uploaded.push(file.name);
    if (uploaded.length === 2) throw Error('offline');
    return { name: file.name };
  };
  api.createProject = async input => {
    creates++;
    assert.equal(input.aspectRatio, '16:9');
    return { project: { ...input, id: 'p', activeCanvasId: 'c', canvases: [{ id: 'c' }] }, canvas: { id: 'c' } };
  };
  const resume = () => prepareHomeLaunch(pending, retry, next => { retry = next; }, store.getState(), 'Untitled');
  await assert.rejects(resume, /offline/);
  await resume();
  const destination = await resume();
  assert.equal(store.getState().viewMode, 'interactive');
  assert.equal(creates, 1);
  assert.deepEqual(uploaded, ['opening.txt', 'ending.md', 'ending.md']);
  assert.deepEqual(destination.attachments, files.map(file => ({ name: file.name })));
});

it('resumes a configured local launch after the second upload fails and releases the checkpoint on success', async () => {
  switchWorkspace();
  const uploads = [];
  const turns = [];
  let creates = 0;
  api.createProject = async input => ({
    project: { ...input, id: 'p' + ++creates, activeCanvasId: 'c', canvases: [{ id: 'c' }] }, canvas: { id: 'c' },
  });
  api.uploadAsset = async (id, file) => {
    uploads.push([id, file.name]);
    if (uploads.length === 2) throw Error('offline');
    return { name: file.name };
  };
  store.setState({
    locale: 'en-US', loadSessions: async () => {}, refreshProjectAssets: async () => {},
    startAgentTurn: async (id, _, draft) => { turns.push({ id, draft }); return true; },
  });
  const launch = (initialPrompt = 'A mystery', initialFiles = files) => store.getState().createProject({
    name: 'test', intent: 'interactive_drama', launchAgent: true, initialPrompt, initialFiles,
  });
  await assert.rejects(launch(), /offline/);
  assert.equal(turns.length, 0);
  await launch();
  assert.equal(creates, 1);
  assert.deepEqual(uploads, [['p1', 'opening.txt'], ['p1', 'ending.md'], ['p1', 'ending.md']]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].id, 'p1');
  assert.equal(turns[0].draft.canvasId, 'c');
  assert.deepEqual(turns[0].draft.attachments, files.map(file => ({ name: file.name })));
  assert.match(turns[0].draft.content, /interactive drama/i);
  assert.doesNotMatch(turns[0].draft.content, /\p{Script=Han}/u);
  await launch();
  assert.equal(creates, 2);
  store.setState({ locale: 'zh-CN' });
  await launch('悬疑');
  assert.match(turns.at(-1).draft.content, /互动影游/);
});

it('starts fresh after changing the prompt or replacing a file with the same name', async () => {
  switchWorkspace();
  const uploads = [];
  let creates = 0;
  api.createProject = async () => ({
    project: { id: 'p' + ++creates, activeCanvasId: 'c', canvases: [{ id: 'c' }] }, canvas: { id: 'c' },
  });
  api.uploadAsset = async (id, file) => {
    uploads.push([id, file.name]);
    if (file === files[1] && creates < 3) throw Error('offline');
    return { name: file.name };
  };
  store.setState({ loadSessions: async () => {}, refreshProjectAssets: async () => {}, startAgentTurn: async () => true });
  const launch = (initialPrompt, initialFiles) => store.getState().createProject({
    name: 'test', intent: 'interactive_drama', launchAgent: true, initialPrompt, initialFiles,
  });
  await assert.rejects(launch('A', files), /offline/);
  await assert.rejects(launch('B', files), /offline/);
  await launch('B', [files[0], new File(['new'], files[1].name)]);
  assert.equal(creates, 3);
  assert.deepEqual(uploads, ['p1', 'p2', 'p3'].flatMap(id => files.map(file => [id, file.name])));
});
