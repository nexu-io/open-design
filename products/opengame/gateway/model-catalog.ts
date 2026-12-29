import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ToolInputError } from '../shared/tool-input-error.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { openTaskWorkspaceFile, resolveBrowsableRoots } from './super-agent-workspace.ts';
import {
  cmsId,
  cmsTextureBundle,
  directGlbId,
  kitId,
  modelBundle,
  modelId,
  ogaId,
  pngBundle,
} from './model-catalog-search.ts';

export {
  CatalogUnavailableError,
  catalogDimension,
  catalogQuery,
  configureModelCatalogCursorSecret,
  getBuiltInKitMeta,
  readBuiltInKitPreview,
  resetModelCatalogCacheForTests,
  searchModels,
} from './model-catalog-search.ts';

async function downloadModel(store: WorkspaceStore, chat: SuperAgentChat, id: string) {
  const roots = await resolveBrowsableRoots(store.directory, chat);
  const root = roots.find(item => item.key === (chat.workingDir ? `custom:${chat.workingDir}` : `workspace:${chat.id}`));
  if (!root) throw new Error('Conversation workspace unavailable');
  if (!chat.workingDir) await store.safePath(`super-agent/work/${chat.id}`, store.directory);
  const cwd = await realpath(root.dir);
  const signal = AbortSignal.timeout(60_000);
  const { contents, folder, name } = await (
    cmsId.test(id) ? cmsTextureBundle(id, signal)
      : ogaId.test(id) ? pngBundle(id, signal)
        : modelBundle(id, signal)
  );
  if (await realpath(root.dir) !== cwd) throw new Error('Conversation workspace changed during download');
  const stage = await mkdtemp(join(cwd, '.model-download-'));
  try {
    for (const [relative, body] of contents) {
      const filename = join(stage, relative);
      await mkdir(dirname(filename), { recursive: true, mode: 0o700 });
      if (await realpath(dirname(filename)) !== dirname(filename)) throw new Error('Invalid model destination');
      await writeFile(filename, body, { flag: 'wx', mode: 0o600 });
    }
    try { await rename(stage, join(cwd, folder)); }
    catch (error) {
      if (!['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      for (const [name, body] of contents) {
        const target = join(cwd, folder, name);
        if (await realpath(target) !== target) throw new Error('Invalid model destination');
        const existing = await openTaskWorkspaceFile([root], root.key, `${folder}/${name}`, { storeDir: store.directory });
        try {
          if (existing.sizeBytes !== body.length || !(await existing.handle.readFile()).equals(body)) throw new Error('Existing model files have changed');
        } finally { await existing.handle.close(); }
      }
    }
    return `${folder}/${name}`;
  } finally { await rm(stage, { recursive: true, force: true }); }
}

const downloads = new Map<string, Promise<string>>();

export function acquireCatalogFile(store: WorkspaceStore, chat: SuperAgentChat, id: unknown) {
  if (typeof id !== 'string' || !(kitId.test(id) || cmsId.test(id) || modelId.test(id) || directGlbId.test(id) || ogaId.test(id))) throw new ToolInputError('Choose a downloadable catalog model, texture, or OpenGameArt PNG ID', 'id', 'invalid_format');
  const key = JSON.stringify([store.directory, chat.id, chat.workingDir, id]);
  const existing = downloads.get(key);
  if (existing) return existing;
  if (downloads.size >= 4) throw new Error('Too many model downloads in progress');
  const pending = downloadModel(store, chat, id).finally(() => downloads.delete(key));
  downloads.set(key, pending);
  return pending;
}
