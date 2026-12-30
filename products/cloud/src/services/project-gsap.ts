import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectPath } from '../../shared/project-validation.ts';
import { scanHtmlOpeningTags } from '@hyperframes/parsers';

export const PROJECT_GSAP_PATH = 'assets/gsap.min.js';

let source: string | undefined;
let warnedMissing = false;

/** Keep the pinned distribution intact, including its license banner. */
export function bundledGsap(): string | undefined {
  try {
    return source ??= readFileSync(new URL(import.meta.resolve('gsap/dist/gsap.min.js')), 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ERR_MODULE_NOT_FOUND') throw error;
    if (!warnedMissing) {
      console.warn('[project-gsap] Bundled GSAP is missing, continuing without it', { code });
      warnedMissing = true;
    }
    return undefined;
  }
}

// The first pass rejects plain text cheaply. Walk only possible matches, skipping
// comments, quoted attributes and raw text without collecting document-wide tags.
function mayLoadGsap(html: string): boolean {
  if (!html.includes(PROJECT_GSAP_PATH) || !/<script[\s/]/i.test(html)) return false;
  if (!/[\s/]src\s*=\s*(?:["']\s*)?[./]*assets\/gsap\.min\.js/i.test(html)) return false;
  const open = /<!--|<([a-z][^\s/>]*)/gi;
  const commentEnd = /--!?>/g;
  const rawEnd = /<\/([a-z]+)(?=[\s/>])/gi;
  const token = /"[^"]*"|'[^']*'|([\s/]src\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>]+)|>/gi;
  let start;
  while ((start = open.exec(html))) {
    if (!start[1]) {
      commentEnd.lastIndex = open.lastIndex;
      if (!commentEnd.test(html)) return false;
      open.lastIndex = commentEnd.lastIndex;
      continue;
    }
    const name = start[1].toLowerCase();
    if (name === 'plaintext') return false;
    token.lastIndex = open.lastIndex;
    let attr;
    while ((attr = token.exec(html))) {
      if (attr[0] === '>') break;
      if (name === 'script' && attr[1] && attr[0].includes(PROJECT_GSAP_PATH)) return true;
    }
    if (!attr) return false;
    open.lastIndex = token.lastIndex;
    if (/^(script|style|textarea|title|xmp|iframe|noembed|noframes)$/.test(name)) {
      rawEnd.lastIndex = open.lastIndex;
      let end;
      do { end = rawEnd.exec(html); } while (end && end[1].toLowerCase() !== name);
      if (!end) return false;
      open.lastIndex = rawEnd.lastIndex;
    }
  }
  return false;
}

/** Only supply the conventional local dependency when a real script tag requests it. */
export async function needsProjectGsap<T extends { readonly path: string }>(
  files: readonly T[],
  readHtml: (file: T) => Promise<string>,
  scan = scanHtmlOpeningTags,
): Promise<boolean> {
  const paths = new Set(files.map(file => file.path));
  if (paths.has(PROJECT_GSAP_PATH) || paths.has('assets') ||
      files.some(file => file.path.startsWith(PROJECT_GSAP_PATH + '/'))) return false;

  for (const file of files) {
    if (!/\.html?$/i.test(file.path)) continue;
    const html = await readHtml(file);
    if (!mayLoadGsap(html)) continue;
    const directory = file.path.slice(0, file.path.lastIndexOf('/') + 1);
    const relative = '../'.repeat(directory.split('/').length - 1) + PROJECT_GSAP_PATH;
    for (const tag of scan(html)) {
      if (tag.name !== 'script' || !tag.closed) continue;
      const src = tag.attributes.find(attr => attr.name === 'src');
      if (src?.kind !== 'value') continue;
      const value = src.value.trim();
      if (value === '/' + PROJECT_GSAP_PATH || value === relative || value === './' + relative) return true;
      // Hyperframes keeps a bare nested path relative to the entry unless a sibling asset exists.
      if ((value === PROJECT_GSAP_PATH || value === './' + PROJECT_GSAP_PATH) &&
          !paths.has(directory + PROJECT_GSAP_PATH)) return true;
    }
  }
  return false;
}

/** Only the disposable cloud render directory receives a physical fallback file. */
export async function hydrateMissingProjectGsap(root: string, files: readonly { path: string }[]): Promise<void> {
  const missing = await needsProjectGsap(files, file =>
    readFile(path.join(root, projectPath(file.path, true)), 'utf8'));
  if (!missing) return;
  const content = bundledGsap();
  if (content === undefined) return;
  const target = path.join(root, PROJECT_GSAP_PATH);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await writeFile(target, content, { flag: 'wx', mode: 0o600 });
}
