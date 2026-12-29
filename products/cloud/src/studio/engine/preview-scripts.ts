import { Worker } from 'node:worker_threads';
import { ensureExternalScriptTag, isJavaScriptType, parsesAsScript, type inlineSubCompositions } from '@hyperframes/core/compiler';
import { decodedUrlPath, encodeUrlPath } from '@hyperframes/parsers/asset-paths';
import { resolveVirtualPath, type VirtualProjectReader } from '../virtual-project-store.ts';
import { MAX_PREVIEW_SCRIPT_PARSE_BYTES } from './preview-html-sources.ts';
import { MAX_PREVIEW_SOURCE_BYTES, previewSizeError } from './preview-sources.ts';
import { isRelativeUrl } from './preview-root-paths.ts';

// Preserve script scope and the compiler's fallback for invalid combinations. On large
// inputs let V8 check classic script syntax off-thread, without retaining an ESTree.
function checkLargeScript(source: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./preview-script-check.ts', import.meta.url), {
      workerData: source, execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    });
    // A timeout, worker failure or memory limit says nothing about script validity.
    const timer = setTimeout(() => {
      reject(new Error('Preview script compilation timed out'));
      void worker.terminate();
    }, 10_000);
    let valid: boolean | undefined;
    worker.once('message', result => { valid = result; });
    worker.once('error', reject);
    worker.once('exit', code => {
      clearTimeout(timer);
      if (code === 0 && typeof valid === 'boolean') resolve(valid);
      else reject(new Error('Script syntax check exited without a result'));
    });
  });
}

export function createScriptMerger() {
  let bytes = 0;
  return async (chunks: readonly string[]): Promise<string | null> => {
    const joined = chunks
      .map(chunk => chunk.trim())
      .filter(Boolean)
      .map(chunk => chunk.endsWith(';') ? chunk : `${chunk}\n;`)
      .join('\n');
    const size = Buffer.byteLength(joined);
    bytes += size;
    const valid = bytes > MAX_PREVIEW_SCRIPT_PARSE_BYTES && size > 256 * 1024
      ? await checkLargeScript(joined) : parsesAsScript(joined);
    return valid ? joined : null;
  };
}

/** Pin project-local blocking scripts to their authorized immutable asset response. */
export function versionLargeScript(el: Element, project: VirtualProjectReader, jsPath: string, baseHref: string): boolean {
  const src = el.getAttribute('src') ?? '';
  if (!isJavaScriptType(el) || !/\.(?:js|cjs)$/i.test(jsPath) || /[?#]/.test(src) ||
      el.hasAttribute('async') || el.hasAttribute('defer') || el.getAttribute('integrity')?.trim()) return false;
  const file = project.getFile(jsPath);
  if (!file?.isText || file.sizeBytes < 32 * 1024) return false;
  el.setAttribute('src', `${baseHref}${encodeUrlPath(jsPath)}?om-script=${file.sha256}`);
  return true;
}

export function collectSceneScripts(
  document: Document,
  items: ReturnType<typeof inlineSubCompositions>['scriptItems'],
  options: {
    sourceDir: string;
    project: VirtualProjectReader;
    account: (text: string) => void;
  },
) {
  const { sourceDir, project, account } = options;
  const seenExternalScripts = new Set<string>();
  const scriptRuns: Array<{ scene?: string; chunks: string[] }> = [];
  function appendScript(content: string, scene?: string) {
    const last = scriptRuns.at(-1);
    if (last && last.scene === scene) last.chunks.push(content);
    else scriptRuns.push({ scene, chunks: [content] });
  }
  const sourceOwners = new Map<string, string | undefined>();
  for (const item of items) {
    if (item.kind === 'inline') continue;
    // A script used by multiple scenes must also work when only one of them is mounted.
    if (!sourceOwners.has(item.src)) sourceOwners.set(item.src, item.scene);
    else if (sourceOwners.get(item.src) !== item.scene) sourceOwners.set(item.src, undefined);
  }
  for (const item of items) {
    if (item.kind === 'inline') {
      appendScript(item.content, item.scene);
      continue;
    }
    if (item.integrity?.trim() || seenExternalScripts.has(item.src)) {
      if (item.integrity?.trim()) ensureExternalScriptTag(document, item.src, item);
      seenExternalScripts.add(item.src);
      continue;
    }
    seenExternalScripts.add(item.src);
    if (isRelativeUrl(item.src) && item.type !== 'module') {
      const resolved = resolveVirtualPath(sourceDir, decodedUrlPath(item.src));
      const scene = sourceOwners.get(item.src);
      const js = resolved ? project.readText(resolved) : null;
      if (js !== null) {
        account(js);
        appendScript(js, scene);
        continue;
      }
    }
    ensureExternalScriptTag(document, item.src, item);
  }
  // Only the emitted runs remain after extraction and deduplication. Even a
  // successful merge must retain their trimmed contents. Reject an oversized
  // expansion before allocating a joined string or sending it to the compiler.
  let minimumBytes = 0;
  for (const { chunks } of scriptRuns) {
    for (const chunk of chunks) {
      minimumBytes += Buffer.byteLength(chunk.trim());
      if (minimumBytes > MAX_PREVIEW_SOURCE_BYTES) throw previewSizeError();
    }
  }
  return scriptRuns;
}
