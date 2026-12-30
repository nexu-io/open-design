import { extractDepsForFile } from './html-treeshake/extractors.ts';
import {
  computeCommonDirectoryPrefix,
  decodeUtf8,
  extnamePosix,
  extractHtmlUncompiledEntryRefs,
  findUncompiledSourceFiles,
  GRAPH_TRAVERSABLE_EXTS,
  htmlHasUncompiledScriptRef,
  isAllowedHtmlBundlePath,
  isIgnoredBundlePath,
  listSortedHtmlCandidates,
  normalizeBundlePosixPath,
  ROOT_BUILT_ENTRY_CANDIDATES,
  TreeShakeError,
  unwrapSingleRootFromPaths,
} from './html-treeshake/paths.ts';
import { createBundleResolver, type ImportMapData } from './html-treeshake/resolver.ts';

export {
  extractHtmlUncompiledEntryRefs,
  findUncompiledSourceFiles,
  isAllowedHtmlBundlePath,
  isIgnoredBundlePath,
  normalizeBundlePosixPath,
  TreeShakeError,
};

export type HtmlBundleOptimizationSummary = {
  entryPath: string;
  originalFileCount: number;
  originalBytes: number;
  keptFileCount: number;
  keptBytes: number;
  removedFileCount: number;
  removedBytes: number;
  removedFiles: string[];
  missingLocalRefs: string[];
  unwrappedPrefix?: string | null;
};

export type LazyBundleEntry = {
  size: number;
  readBytes: () => Promise<Uint8Array>;
};

export type TreeShakeOptions = {
  requestedEntry?: string;
  unwrapSingleRoot?: boolean;
  postUnwrapSingleRoot?: boolean;
  maxRemovedList?: number;
};

export type TreeShakeResult = {
  entryPath: string;
  files: Map<string, Uint8Array>;
  optimization: HtmlBundleOptimizationSummary;
};

export type TreeShakeLazyResult = {
  entryPath: string;
  keptPathBySourcePath: Map<string, string>;
  sourcePathByKeptPath: Map<string, string>;
  cachedBytes: Map<string, Uint8Array>;
  optimization: HtmlBundleOptimizationSummary;
};

interface PreparedInput<T> {
  activeByPath: Map<string, { sourcePath: string; value: T; size: number }>;
  activePaths: string[];
  filteredPathsLookup: Set<string>;
  preRemoved: Array<{ path: string; size: number }>;
  prePrefix: string | null;
  totalOriginalCount: number;
  totalOriginalBytes: number;
}

function prepareInputs<T>(
  entries: Iterable<[string, T, number]>,
  unwrapSingleRoot: boolean,
): PreparedInput<T> {
  const cleaned: Array<{ sourcePath: string; value: T; size: number }> = [];
  const filteredUnsupported: Array<{ path: string; size: number }> = [];
  const ignoredRemoved: Array<{ path: string; size: number }> = [];
  let totalOriginalCount = 0;
  let totalOriginalBytes = 0;

  for (const [rawPath, value, size] of entries) {
    const clean = normalizeBundlePosixPath(rawPath);
    if (!clean) continue;
    totalOriginalCount += 1;
    totalOriginalBytes += size;
    if (isIgnoredBundlePath(clean)) ignoredRemoved.push({ path: clean, size });
    else if (!isAllowedHtmlBundlePath(clean)) filteredUnsupported.push({ path: clean, size });
    else cleaned.push({ sourcePath: clean, value, size });
  }

  const unwrapInputPaths = [...cleaned.map(i => i.sourcePath), ...filteredUnsupported.map(i => i.path)];
  const preUnwrap = unwrapSingleRoot
    ? unwrapSingleRootFromPaths(unwrapInputPaths)
    : { prefix: null, mapped: new Map(unwrapInputPaths.map(p => [p, p])) };

  const activeByPath = new Map<string, { sourcePath: string; value: T; size: number }>();
  for (const item of cleaned) {
    const mapped = preUnwrap.mapped.get(item.sourcePath) ?? item.sourcePath;
    activeByPath.set(mapped, item);
  }
  const filteredPathsLookup = new Set<string>();
  const unwrappedFilteredRemoved: Array<{ path: string; size: number }> = [];
  for (const item of filteredUnsupported) {
    const mapped = preUnwrap.mapped.get(item.path) ?? item.path;
    filteredPathsLookup.add(mapped);
    filteredPathsLookup.add(mapped.toLowerCase());
    unwrappedFilteredRemoved.push({ path: mapped, size: item.size });
  }

  return {
    activeByPath,
    activePaths: [...activeByPath.keys()].sort((a, b) => a.localeCompare(b)),
    filteredPathsLookup,
    preRemoved: [...ignoredRemoved, ...unwrappedFilteredRemoved],
    prePrefix: preUnwrap.prefix,
    totalOriginalCount,
    totalOriginalBytes,
  };
}

function finalizeSummary(input: {
  finalEntryPath: string;
  originalFileCount: number;
  originalBytes: number;
  keptFileCount: number;
  keptBytes: number;
  removedEntries: Array<{ path: string; size: number }>;
  missingRefs: string[];
  unwrappedPrefix: string | null;
  maxRemovedList: number;
}): HtmlBundleOptimizationSummary {
  const sortedRemoved = [...input.removedEntries].sort((a, b) => a.path.localeCompare(b.path));
  const removedBytes = sortedRemoved.reduce((sum, item) => sum + item.size, 0);
  const dedupMissing: string[] = [];
  const seenMissing = new Set<string>();
  for (const ref of input.missingRefs) {
    if (!seenMissing.has(ref)) {
      seenMissing.add(ref);
      dedupMissing.push(ref);
      if (dedupMissing.length >= 12) break;
    }
  }
  return {
    entryPath: input.finalEntryPath,
    originalFileCount: input.originalFileCount,
    originalBytes: input.originalBytes,
    keptFileCount: input.keptFileCount,
    keptBytes: input.keptBytes,
    removedFileCount: sortedRemoved.length,
    removedBytes,
    removedFiles: sortedRemoved.slice(0, input.maxRemovedList).map(item => item.path),
    missingLocalRefs: dedupMissing,
    ...(input.unwrappedPrefix ? { unwrappedPrefix: input.unwrappedPrefix } : {}),
  };
}

function buildTreeShakeOptimization<T>(
  prep: PreparedInput<T>,
  visited: ReadonlySet<string>,
  finalEntryPath: string,
  keptFileCount: number,
  keptBytes: number,
  missingRefs: string[],
  postPrefix: string | null,
  maxRemovedList?: number,
): HtmlBundleOptimizationSummary {
  const removedEntries = [...prep.preRemoved];
  for (const p of prep.activePaths) {
    if (!visited.has(p)) removedEntries.push({ path: p, size: prep.activeByPath.get(p)!.size });
  }
  const combinedPrefix = prep.prePrefix && postPrefix
    ? `${prep.prePrefix}/${postPrefix}`
    : prep.prePrefix ?? postPrefix;
  return finalizeSummary({
    finalEntryPath,
    originalFileCount: prep.totalOriginalCount,
    originalBytes: prep.totalOriginalBytes,
    keptFileCount,
    keptBytes,
    removedEntries,
    missingRefs,
    unwrappedPrefix: combinedPrefix,
    maxRemovedList: maxRemovedList ?? 200,
  });
}

function findBuiltCandidates(htmlCandidates: readonly string[]): { rootIndex: string | undefined; builtCandidates: string[] } {
  const rootIndex = htmlCandidates.find(p => /^index\.html?$/i.test(p));
  const builtCandidates = rootIndex
    ? ROOT_BUILT_ENTRY_CANDIDATES
        .map(c => htmlCandidates.find(p => p.toLowerCase() === c))
        .filter((p): p is string => Boolean(p))
    : [];
  return { rootIndex, builtCandidates };
}

function pickBuiltEntryFallback(
  htmlCandidates: readonly string[],
  hasUncompiled: (candidatePath: string) => boolean,
): string {
  const { rootIndex, builtCandidates } = findBuiltCandidates(htmlCandidates);
  if (rootIndex) {
    if (builtCandidates.length > 0 && hasUncompiled(rootIndex)) {
      for (const built of builtCandidates) {
        if (!hasUncompiled(built)) return built;
      }
    }
    return rootIndex;
  }
  return htmlCandidates.find(p => /(?:^|\/)index\.html?$/i.test(p)) ?? htmlCandidates[0]!;
}

async function pickBuiltEntryFallbackAsync(
  htmlCandidates: readonly string[],
  hasUncompiled: (candidatePath: string) => Promise<boolean>,
): Promise<string> {
  const { rootIndex, builtCandidates } = findBuiltCandidates(htmlCandidates);
  if (rootIndex) {
    if (builtCandidates.length > 0 && (await hasUncompiled(rootIndex))) {
      for (const built of builtCandidates) {
        if (!(await hasUncompiled(built))) return built;
      }
    }
    return rootIndex;
  }
  return htmlCandidates.find(p => /(?:^|\/)index\.html?$/i.test(p)) ?? htmlCandidates[0]!;
}

export function treeShakeHtmlBundle(
  files: ReadonlyMap<string, Uint8Array>,
  options?: TreeShakeOptions,
): TreeShakeResult {
  const prep = prepareInputs(
    [...files.entries()].map(([p, bytes]) => [p, bytes, bytes.byteLength] as [string, Uint8Array, number]),
    options?.unwrapSingleRoot !== false,
  );

  const { requestedHit, htmlCandidates } = listSortedHtmlCandidates(prep.activePaths, options?.requestedEntry);
  const entryPath = requestedHit ?? pickBuiltEntryFallback(
    htmlCandidates,
    p => htmlHasUncompiledScriptRef(decodeUtf8(prep.activeByPath.get(p)!.value)),
  );

  const resolver = createBundleResolver(prep.activePaths, entryPath);
  const importMaps: ImportMapData[] = [];
  const visited = new Set<string>([entryPath]);
  const queue: string[] = [entryPath];
  const missingRefs: string[] = [];

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    if (!GRAPH_TRAVERSABLE_EXTS.has(extnamePosix(current))) continue;
    const item = prep.activeByPath.get(current);
    if (!item) continue;
    const extracted = extractDepsForFile(current, decodeUtf8(item.value), entryPath, importMaps, resolver, prep.filteredPathsLookup);
    if (extracted.missingRefs.length > 0) missingRefs.push(...extracted.missingRefs);
    for (const dep of extracted.deps) {
      if (!visited.has(dep) && prep.activeByPath.has(dep)) {
        visited.add(dep);
        queue.push(dep);
      }
    }
  }

  const keptRawPaths = [...visited].sort((a, b) => a.localeCompare(b));
  const postPrefix = options?.postUnwrapSingleRoot !== false && !options?.requestedEntry
    ? computeCommonDirectoryPrefix(keptRawPaths)
    : null;

  const finalFiles = new Map<string, Uint8Array>();
  let keptBytes = 0;
  for (const p of keptRawPaths) {
    const bytes = prep.activeByPath.get(p)!.value;
    keptBytes += bytes.byteLength;
    finalFiles.set(postPrefix ? p.slice(postPrefix.length + 1) : p, bytes);
  }
  const finalEntryPath = postPrefix ? entryPath.slice(postPrefix.length + 1) : entryPath;
  const optimization = buildTreeShakeOptimization(
    prep,
    visited,
    finalEntryPath,
    finalFiles.size,
    keptBytes,
    missingRefs,
    postPrefix,
    options?.maxRemovedList,
  );
  return { entryPath: finalEntryPath, files: finalFiles, optimization };
}

export async function treeShakeHtmlBundleLazy(
  entries: ReadonlyMap<string, LazyBundleEntry>,
  options?: TreeShakeOptions,
): Promise<TreeShakeLazyResult> {
  const prep = prepareInputs(
    [...entries.entries()].map(([p, entry]) => [p, entry, entry.size] as [string, LazyBundleEntry, number]),
    options?.unwrapSingleRoot !== false,
  );

  const cachedByActivePath = new Map<string, Uint8Array>();
  const readTextByPath = async (activePath: string): Promise<string> => {
    let bytes = cachedByActivePath.get(activePath);
    if (!bytes) {
      const item = prep.activeByPath.get(activePath);
      if (!item) return '';
      bytes = await item.value.readBytes();
      cachedByActivePath.set(activePath, bytes);
    }
    return decodeUtf8(bytes);
  };

  const { requestedHit, htmlCandidates } = listSortedHtmlCandidates(prep.activePaths, options?.requestedEntry);
  const entryPath = requestedHit ?? (await pickBuiltEntryFallbackAsync(
    htmlCandidates,
    async (p) => htmlHasUncompiledScriptRef(await readTextByPath(p).catch(() => {
      // fail-open: treat unreadable fallback html candidate as compiled
      return '';
    })),
  ));

  const resolver = createBundleResolver(prep.activePaths, entryPath);
  const importMaps: ImportMapData[] = [];
  const visited = new Set<string>([entryPath]);
  const queue: string[] = [entryPath];
  const missingRefs: string[] = [];

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    if (!GRAPH_TRAVERSABLE_EXTS.has(extnamePosix(current)) || !prep.activeByPath.has(current)) continue;
    const text = await readTextByPath(current);
    const extracted = extractDepsForFile(current, text, entryPath, importMaps, resolver, prep.filteredPathsLookup);
    if (extracted.missingRefs.length > 0) missingRefs.push(...extracted.missingRefs);
    for (const dep of extracted.deps) {
      if (!visited.has(dep) && prep.activeByPath.has(dep)) {
        visited.add(dep);
        queue.push(dep);
      }
    }
  }

  const keptActivePaths = [...visited].sort((a, b) => a.localeCompare(b));
  const postPrefix = options?.postUnwrapSingleRoot !== false && !options?.requestedEntry
    ? computeCommonDirectoryPrefix(keptActivePaths)
    : null;

  const keptPathBySourcePath = new Map<string, string>();
  const sourcePathByKeptPath = new Map<string, string>();
  const cachedBytes = new Map<string, Uint8Array>();
  let keptBytes = 0;

  for (const activePath of keptActivePaths) {
    const item = prep.activeByPath.get(activePath)!;
    const keptPath = postPrefix ? activePath.slice(postPrefix.length + 1) : activePath;
    keptPathBySourcePath.set(item.sourcePath, keptPath);
    sourcePathByKeptPath.set(keptPath, item.sourcePath);
    keptBytes += item.size;
    const maybeCached = cachedByActivePath.get(activePath);
    if (maybeCached) cachedBytes.set(keptPath, maybeCached);
  }
  const finalEntryPath = postPrefix ? entryPath.slice(postPrefix.length + 1) : entryPath;
  const optimization = buildTreeShakeOptimization(
    prep,
    visited,
    finalEntryPath,
    keptPathBySourcePath.size,
    keptBytes,
    missingRefs,
    postPrefix,
    options?.maxRemovedList,
  );
  return { entryPath: finalEntryPath, keptPathBySourcePath, sourcePathByKeptPath, cachedBytes, optimization };
}
