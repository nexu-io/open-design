import {
  dirnamePosix,
  DYNAMIC_ASSET_SUFFIX_RE,
  isRemoteOrSpecialUri,
  normalizePosixSegments,
  stripQueryAndHash,
} from './paths.ts';

export type ImportMapData = {
  imports?: Record<string, string>;
  scopes?: Record<string, Record<string, string>>;
};

export type BundleResolver = {
  resolveExact(fromDir: string, rawRef: string, probeDirs?: readonly string[]): string | null;
  resolveModule(fromDir: string, specifier: string, importerRelPath: string, importMaps: readonly ImportMapData[]): string | null;
  resolvePattern(fromDir: string, rawPrefix: string, rawSuffix: string, probeDirs?: readonly string[]): string[];
  matchStaticCandidate(candidate: string): string | null;
};

const VIRTUAL_ORIGIN = 'https://explore-bundle.local/';
const RELATIVE_OR_ROOT_RE = /^(?:\.{1,2}\/|\/)/;
const MODULE_PROBE_SUFFIXES = ['', '.js', '.mjs', '.cjs', '.json', '/index.js', '/index.mjs'] as const;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchSingleImportTable(
  mapping: Record<string, string> | undefined,
  candidates: readonly string[],
  baseHref: string,
): string | null {
  if (!mapping) return null;
  let longestPrefixLen = -1;
  let longestPrefixTarget: string | null = null;

  for (const [alias, resolved] of Object.entries(mapping)) {
    if (typeof resolved !== 'string') continue;
    const expandedKey = RELATIVE_OR_ROOT_RE.test(alias) ? new URL(alias, baseHref).href : alias;
    for (const candidate of candidates) {
      if (candidate === expandedKey) return resolved;
      if (expandedKey.endsWith('/') && candidate.startsWith(expandedKey) && expandedKey.length > longestPrefixLen) {
        longestPrefixLen = expandedKey.length;
        longestPrefixTarget = resolved + candidate.slice(expandedKey.length);
      }
    }
  }
  return longestPrefixTarget;
}

function resolveSpecifierViaImportMaps(
  specifier: string,
  importerRelPath: string,
  entryDir: string,
  importMaps: readonly ImportMapData[],
): string | null {
  if (importMaps.length === 0) return null;
  const rootHref = new URL(entryDir ? `${entryDir}/` : '', VIRTUAL_ORIGIN).href;
  const importerHref = new URL(importerRelPath, VIRTUAL_ORIGIN).href;
  const lookupKeys = RELATIVE_OR_ROOT_RE.test(specifier)
    ? [specifier, new URL(specifier, importerHref).href]
    : [specifier];

  for (const importMap of importMaps) {
    if (importMap.scopes) {
      const sortedScopes = Object.entries(importMap.scopes)
        .map(([prefix, entries]) => ({ href: new URL(prefix, rootHref).href, entries }))
        .sort((a, b) => b.href.length - a.href.length);
      for (const scope of sortedScopes) {
        if (!importerHref.startsWith(scope.href)) continue;
        const scopedHit = matchSingleImportTable(scope.entries, lookupKeys, rootHref);
        if (scopedHit !== null) return scopedHit;
      }
    }
    const defaultHit = matchSingleImportTable(importMap.imports, lookupKeys, rootHref);
    if (defaultHit !== null) return defaultHit;
  }
  return null;
}

export function createBundleResolver(
  allPaths: readonly string[],
  entryPath: string,
): BundleResolver {
  const exactSet = new Set(allPaths);
  const lowerToExact = new Map<string, string>();
  for (const p of allPaths) {
    const lower = p.toLowerCase();
    if (!lowerToExact.has(lower)) lowerToExact.set(lower, p);
  }
  const entryDir = dirnamePosix(entryPath);

  const matchStaticCandidate = (candidate: string): string | null => {
    const norm = normalizePosixSegments(candidate);
    if (!norm) return null;
    if (exactSet.has(norm)) return norm;
    return lowerToExact.get(norm.toLowerCase()) ?? null;
  };

  const resolveExact = (
    fromDir: string,
    rawRef: string,
    extraDirs: readonly string[] = [],
  ): string | null => {
    const clean = stripQueryAndHash(rawRef);
    if (!clean || isRemoteOrSpecialUri(clean)) return null;

    if (clean.startsWith('/')) {
      const rootStripped = clean.replace(/^\/+/, '');
      const rootHit = matchStaticCandidate(rootStripped);
      if (rootHit) return rootHit;
      return entryDir ? matchStaticCandidate(`${entryDir}/${rootStripped}`) : null;
    }

    const searchDirs: string[] = [];
    const pushDir = (d: string) => {
      if (!searchDirs.includes(d)) searchDirs.push(d);
    };
    pushDir(fromDir);
    for (const d of extraDirs) pushDir(d);
    if (entryDir) pushDir(entryDir);
    pushDir('');

    for (const dir of searchDirs) {
      const hit = matchStaticCandidate(dir ? `${dir}/${clean}` : clean);
      if (hit) return hit;
    }
    return null;
  };

  const probeModuleFile = (dir: string, spec: string): string | null => {
    const clean = stripQueryAndHash(spec);
    if (!clean || isRemoteOrSpecialUri(clean)) return null;
    const bases: string[] = [];
    if (clean.startsWith('/')) {
      const stripped = clean.replace(/^\/+/, '');
      const rootNorm = normalizePosixSegments(stripped);
      if (rootNorm) bases.push(rootNorm);
      if (entryDir) {
        const scopedNorm = normalizePosixSegments(`${entryDir}/${stripped}`);
        if (scopedNorm && !bases.includes(scopedNorm)) bases.push(scopedNorm);
      }
    } else {
      const relNorm = normalizePosixSegments(dir ? `${dir}/${clean}` : clean);
      if (relNorm) bases.push(relNorm);
    }

    for (const base of bases) {
      for (const suffix of MODULE_PROBE_SUFFIXES) {
        const hit = matchStaticCandidate(`${base}${suffix}`);
        if (hit) return hit;
      }
    }
    return null;
  };

  const resolveModule = (
    fromDir: string,
    specifier: string,
    importerRelPath: string,
    importMaps: readonly ImportMapData[],
  ): string | null => {
    const mapped = resolveSpecifierViaImportMaps(specifier, importerRelPath, entryDir, importMaps);
    const candidateSpec = mapped ?? specifier;
    const searchDirs: string[] = [];
    if (mapped !== null) {
      searchDirs.push(entryDir, '');
    } else {
      searchDirs.push(fromDir);
      if (entryDir && entryDir !== fromDir) searchDirs.push(entryDir);
      if (fromDir !== '' && entryDir !== '') searchDirs.push('');
    }
    for (const dir of searchDirs) {
      const hit = probeModuleFile(dir, candidateSpec);
      if (hit) return hit;
    }
    return null;
  };

  const resolvePattern = (
    fromDir: string,
    rawPrefix: string,
    rawSuffix: string,
    extraDirs: readonly string[] = [],
  ): string[] => {
    const suffix = stripQueryAndHash(rawSuffix);
    if (!DYNAMIC_ASSET_SUFFIX_RE.test(suffix)) return [];
    const prefix = rawPrefix.trimStart();
    if (isRemoteOrSpecialUri(prefix)) return [];
    const meaningfulPrefix = prefix.replace(/^\.\//, '');
    if (!meaningfulPrefix.includes('/') && meaningfulPrefix.length < 2) return [];

    const baseDirs: string[] = [];
    if (prefix.startsWith('/')) {
      baseDirs.push('');
      if (entryDir) baseDirs.push(entryDir);
    } else {
      baseDirs.push(fromDir);
      for (const d of extraDirs) {
        if (!baseDirs.includes(d)) baseDirs.push(d);
      }
      if (entryDir && !baseDirs.includes(entryDir)) baseDirs.push(entryDir);
      if (!baseDirs.includes('')) baseDirs.push('');
    }

    const matched = new Set<string>();
    for (const dir of baseDirs) {
      const rawJoinedPrefix = prefix.startsWith('/')
        ? prefix.replace(/^\/+/, '')
        : dir
          ? `${dir}/${prefix}`
          : prefix;
      const trailingSlash = rawJoinedPrefix.endsWith('/');
      const normPrefix = normalizePosixSegments(rawJoinedPrefix);
      if (normPrefix === null) continue;
      const finalPrefix = normPrefix && trailingSlash ? `${normPrefix}/` : normPrefix;
      const re = new RegExp(`^${escapeRegExp(finalPrefix)}.*${escapeRegExp(suffix)}$`, 'i');
      for (const p of allPaths) {
        if (re.test(p)) matched.add(p);
      }
    }
    return [...matched];
  };

  return { resolveExact, resolveModule, resolvePattern, matchStaticCandidate };
}
