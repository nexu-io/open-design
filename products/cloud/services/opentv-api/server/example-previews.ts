import { serveStatic } from '@hono/node-server/serve-static';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Handler, Hono } from 'hono';
import { hostedApiPrefix } from '../../../packages/opentv-shared/api-prefix.ts';
import { REPO_ROOT } from './paths.ts';

const samples = ['short-drama-neon-rain', 'comic-drama-cyber-changan'] as const;

function bundledMedia(root: string, file: string): Handler {
  const filename = path.resolve(root, file);
  const serve = serveStatic({ path: filename });
  return async (c, next) => {
    // Refuse links in the media directory or the file itself.
    const actual = await realpath(filename).catch(() => null);
    if (!actual || actual !== path.join(await realpath(root), file)) return c.notFound();
    if (!(await stat(actual)).isFile()) return c.notFound();
    c.header('Accept-Ranges', 'bytes');
    return serve(c, next);
  };
}

// Only literal routes and bundled files. No project, path or filename from a request.
export function registerExamplePreviews(app: Hono, root = path.join(REPO_ROOT, 'examples')) {
  for (const id of samples) {
    const files = { 'poster.png': 'thumb-2.png', 'preview.mp4': 'final.mp4' };
    for (const [name, file] of Object.entries(files)) {
      app.get(`${hostedApiPrefix}/examples/${id}/${name}`, bundledMedia(root, path.join(id, file)));
    }
  }
}

export function registerProductCovers(api: Hono, dist: string) {
  const covers = [
    'ab-compare', 'cyber-changan', 'digital-lipsync', 'mecha-wasteland',
    'midnight-call', 'neon-rain', 'twist-revenge', 'xianxia-sword',
  ];
  const stills = [
    'project-studio', 'project-film', 'project-storyboard',
    'ig-midnight-station', 'ig-game-cyber-boss', 'ig-palace-reborn', 'ig-game-fantasy-fork',
    'ig-neon-rain', 'ig-game-anime-mystery', 'ig-rooftop-sunset', 'ig-game-pixel-dungeon',
  ];
  for (const file of [
    ...covers.map(name => `covers/${name}.jpg`),
    ...stills.map(name => `stills/${name}.webp`),
  ]) {
    api.get('/' + file, bundledMedia(dist, file));
  }
}
