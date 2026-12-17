// Offline `.fig` import orchestrator.
//
// Ties the offline decoder (`fig-decode.ts`) to the shared REST-path helpers
// (`walkNode` + `liftTokens`) so an uploaded `.fig` produces the exact same
// `figma/` snapshot the OAuth `figma-extract` atom writes — plus a thumbnail
// and an agent-facing `DESIGN-context.md` inventory. Everything downstream
// (design-system generation, the chat reshape run, `token-map`) consumes that
// one snapshot.

import path from 'node:path';
import { promises as fsp } from 'node:fs';
import type {
  FigmaImportResult,
  FigmaInventory,
} from '@open-design/contracts';
import {
  walkNode,
  liftTokens,
  type FigmaApiNode,
  type FigmaNode,
} from '../plugins/atoms/figma-extract.js';
import { decodeFigFile } from './fig-decode.js';
import { decodePenFile, type PenVariable } from './pen-decode.js';

export interface FigmaImportOptions {
  /** Absolute staging root; the snapshot lands under `<cwd>/<subdir>/`. */
  cwd: string;
  /** Snapshot subdirectory. Default `figma`. */
  subdir?: string;
  /** Human label (uploaded file name or Figma file title). */
  label?: string;
  /** Optional design brief folded into the suggested reshape prompt. */
  notes?: string;
  /** Per-asset size cap in bytes (default 12 MiB). */
  assetMaxBytes?: number;
}

const DEFAULT_SUBDIR = 'figma';
const DEFAULT_ASSET_MAX = 12 * 1024 * 1024;
const MAX_CONTEXT_COLORS = 24;
const MAX_CONTEXT_COMPONENTS = 30;
const MAX_CONTEXT_VARIABLES = 60;

/**
 * Decode `.fig` bytes fully offline and write the canonical snapshot.
 * Never throws on a partially-decodable file — it degrades to the assets
 * the ZIP layer recovered and reports that in `inventory.decoded`.
 */
export async function importFigmaFromBytes(
  bytes: Uint8Array,
  opts: FigmaImportOptions,
): Promise<FigmaImportResult> {
  const decoded = await decodeFigFile(bytes);
  return await writeDesignSnapshot(decoded, opts, {
    format: FORMATS.fig,
    unsupported: [],
    meta: { container: decoded.source, figMeta: decoded.meta ?? null },
  });
}

/**
 * Parse a Pencil `.pen` document (plain JSON) and write the same snapshot a
 * `.fig` import writes. The original document is kept as `source.pen`, since
 * flex layout and other properties without a REST equivalent live only there,
 * and every variable is written to `variables.json`.
 */
export async function importPenFromBytes(
  bytes: Uint8Array,
  opts: FigmaImportOptions,
): Promise<FigmaImportResult> {
  const pen = decodePenFile(bytes);
  return await writeDesignSnapshot(
    { ...pen, images: new Map(), thumbnail: null },
    { ...opts, label: opts.label ?? 'pencil-import' },
    {
      format: FORMATS.pen,
      unsupported: pen.unsupportedNodes,
      variables: pen.variables,
      sourceFile: { name: 'source.pen', bytes },
      meta: { penVersion: pen.version },
    },
  );
}

interface SnapshotFormat {
  inventorySource: FigmaInventory['source'];
  metaSource: string;
  /** Title prefix in DESIGN-context.md and the noun in the suggested prompt. */
  kind: string;
  extension: string;
}

const FORMATS = {
  fig: { inventorySource: 'fig-file', metaSource: 'offline-fig', kind: 'Figma', extension: '.fig' },
  pen: { inventorySource: 'pen-file', metaSource: 'offline-pen', kind: 'Pencil', extension: '.pen' },
} satisfies Record<string, SnapshotFormat>;

interface DecodedDesign {
  document: FigmaApiNode | null;
  images: Map<string, Uint8Array>;
  thumbnail: Uint8Array | null;
  fonts: Array<{ family: string; styles: string[] }>;
  warnings: string[];
  decoded: boolean;
  nodeCount: number;
}

interface SnapshotExtras {
  format: SnapshotFormat;
  unsupported: Array<{ id: string; type: string; reason: string }>;
  variables?: PenVariable[];
  sourceFile?: { name: string; bytes: Uint8Array };
  meta: Record<string, unknown>;
}

async function writeDesignSnapshot(
  decoded: DecodedDesign,
  opts: FigmaImportOptions,
  extras: SnapshotExtras,
): Promise<FigmaImportResult> {
  const cwd = path.resolve(opts.cwd);
  const subdir = opts.subdir ?? DEFAULT_SUBDIR;
  const label = opts.label ?? 'figma-import';
  const assetMaxBytes = opts.assetMaxBytes ?? DEFAULT_ASSET_MAX;
  const { format } = extras;

  // Flatten the rebuilt document with the shared walker so the offline tree
  // and the REST tree are byte-for-byte the same shape on disk.
  const tree: FigmaNode[] = [];
  const unsupported = [...extras.unsupported];
  if (decoded.document) {
    walkNode(decoded.document, undefined, tree, unsupported);
  }
  const tokens = liftTokens(tree);
  // Named color variables become named color tokens, so the generated design
  // system keeps the author's names instead of only raw values. A variable
  // names the raw token of its value; a second variable with the same value
  // gets its own entry rather than renaming the first.
  for (const variable of extras.variables ?? []) {
    if (variable.type !== 'color' || typeof variable.value !== 'string') continue;
    const value = variable.value.toLowerCase();
    const source = `variable:${variable.name}`;
    const unclaimed = tokens.colors.find((token) => (
      token.value.toLowerCase() === value && !token.sources.some((s) => s.startsWith('variable:'))
    ));
    if (unclaimed) {
      unclaimed.name = variable.name;
      unclaimed.sources.push(source);
    } else {
      tokens.colors.push({ kind: 'color', value, name: variable.name, sources: [source], usage: [] });
    }
  }

  const figmaDir = path.join(cwd, subdir);
  const assetsDir = path.join(figmaDir, 'assets');
  await fsp.mkdir(assetsDir, { recursive: true });

  const written: string[] = [];
  const rel = (abs: string) => path.relative(cwd, abs).split(path.sep).join('/');

  await writeJson(path.join(figmaDir, 'tree.json'), tree);
  written.push(rel(path.join(figmaDir, 'tree.json')));
  await writeJson(path.join(figmaDir, 'tokens.json'), tokens);
  written.push(rel(path.join(figmaDir, 'tokens.json')));
  if (extras.variables) {
    await writeJson(path.join(figmaDir, 'variables.json'), extras.variables);
    written.push(rel(path.join(figmaDir, 'variables.json')));
  }
  if (extras.sourceFile) {
    const file = path.join(figmaDir, extras.sourceFile.name);
    await fsp.writeFile(file, extras.sourceFile.bytes);
    written.push(rel(file));
  }

  // Embedded assets (the ZIP `images/` blobs). Even unreferenced ones are
  // useful to the agent, so we lift them all up to the cap.
  let assetCount = 0;
  for (const [hash, data] of decoded.images) {
    if (data.byteLength > assetMaxBytes) continue;
    const ext = detectImageExt(data);
    const safe = hash.replace(/[^a-z0-9]+/gi, '').slice(0, 64) || `asset-${assetCount}`;
    const file = path.join(assetsDir, `${safe}.${ext}`);
    await fsp.writeFile(file, data);
    written.push(rel(file));
    assetCount += 1;
  }

  let thumbnailPath: string | undefined;
  if (decoded.thumbnail) {
    const file = path.join(figmaDir, 'thumbnail.png');
    await fsp.writeFile(file, decoded.thumbnail);
    thumbnailPath = rel(file);
    written.push(thumbnailPath);
  }

  const inventory = buildInventory(decoded, tree, tokens, assetCount, format.inventorySource);

  const contextMd = renderDesignContext({
    label, inventory, tree, tokens, thumbnailPath, notes: opts.notes, format,
    variables: extras.variables, sourcePath: extras.sourceFile ? `${subdir}/${extras.sourceFile.name}` : undefined,
  });
  const contextFile = path.join(figmaDir, 'DESIGN-context.md');
  await fsp.writeFile(contextFile, contextMd, 'utf8');
  const contextPath = rel(contextFile);
  written.push(contextPath);

  const meta = {
    source: format.metaSource,
    label,
    decoded: decoded.decoded,
    ...extras.meta,
    nodeCount: decoded.nodeCount,
    assetCount,
    hasThumbnail: Boolean(thumbnailPath),
    fonts: decoded.fonts,
    unsupportedNodes: unsupported,
    warnings: decoded.warnings,
    exportedAt: new Date().toISOString(),
  };
  await writeJson(path.join(figmaDir, 'meta.json'), meta);
  written.push(rel(path.join(figmaDir, 'meta.json')));

  const result: FigmaImportResult = {
    snapshotDir: rel(figmaDir),
    files: written,
    inventory,
    contextPath,
    suggestedPrompt: buildSuggestedPrompt(format, label, inventory, contextPath, thumbnailPath, opts.notes),
    label,
  };
  if (thumbnailPath) result.thumbnailPath = thumbnailPath;
  return result;
}

// ---------------------------------------------------------------------------
// Inventory + context rendering
// ---------------------------------------------------------------------------

function buildInventory(
  decoded: DecodedDesign,
  tree: FigmaNode[],
  tokens: ReturnType<typeof liftTokens>,
  assetCount: number,
  source: FigmaInventory['source'],
): FigmaInventory {
  let pageCount = 0;
  let frameCount = 0;
  let componentCount = 0;
  for (const node of tree) {
    if (node.type === 'CANVAS') pageCount += 1;
    else if (node.type === 'FRAME') frameCount += 1;
    else if (node.type === 'COMPONENT' || node.type === 'INSTANCE') componentCount += 1;
  }
  const colors = tokens.colors.map((c) => c.value).slice(0, MAX_CONTEXT_COLORS);
  return {
    decoded: decoded.decoded,
    source,
    nodeCount: decoded.nodeCount,
    pageCount,
    frameCount,
    componentCount,
    colors,
    fonts: decoded.fonts,
    assetCount,
    hasThumbnail: Boolean(decoded.thumbnail),
    warnings: decoded.warnings,
  };
}

interface ContextArgs {
  label: string;
  inventory: FigmaInventory;
  tree: FigmaNode[];
  tokens: ReturnType<typeof liftTokens>;
  thumbnailPath?: string | undefined;
  notes?: string | undefined;
  format: SnapshotFormat;
  variables?: PenVariable[] | undefined;
  sourcePath?: string | undefined;
}

const COMPONENT_NAME_RE = /(button|card|modal|dialog|input|nav|tab|menu|toast|badge|avatar|table|list|toolbar|sidebar|header|footer|chip|tooltip|dropdown|accordion|banner|hero|form|field)/i;

function renderDesignContext(args: ContextArgs): string {
  const { label, inventory, tree, tokens, thumbnailPath, notes, format, variables, sourcePath } = args;
  const componentNames = Array.from(
    new Set(tree.filter((n) => COMPONENT_NAME_RE.test(n.name)).map((n) => n.name.trim())),
  ).slice(0, MAX_CONTEXT_COMPONENTS);
  const fonts = inventory.fonts.map((f) => `- ${f.family} — ${f.styles.join(', ')}`);
  const colors = tokens.colors.slice(0, MAX_CONTEXT_COLORS).map((c) => `- \`${c.value}\`${c.name ? ` — ${c.name}` : ''}`);

  const lines: string[] = [
    `# ${format.kind} import: ${label}`,
    '',
    inventory.decoded
      ? `Decoded fully offline from the \`${format.extension}\`${format.extension === '.fig' ? ' (no Figma account)' : ''}. This is the binding visual contract for anything built from it — use the real tokens, type, spacing, and assets below rather than re-inventing them.`
      : 'Only the embedded assets and preview could be recovered from this `.fig` (the node tree did not decode). Build from the thumbnail and assets, and ask for a fresh export or a screenshot if more fidelity is needed.',
    '',
    '## Snapshot',
    '',
    `- Tree: \`figma/tree.json\` (${inventory.nodeCount} nodes)`,
    `- Tokens: \`figma/tokens.json\``,
    ...(variables ? [`- Variables: \`figma/variables.json\` (${variables.length})`] : []),
    ...(sourcePath ? [`- Source: \`${sourcePath}\` — the original document; read it for flex layout (gap, padding, alignment) and properties the tree omits`] : []),
    `- Assets: \`figma/assets/\` (${inventory.assetCount} files)`,
    thumbnailPath ? `- Preview: \`${thumbnailPath}\` — treat as visual ground truth` : '- Preview: none shipped in this file',
    '',
    '## Inventory',
    '',
    `- Pages: ${inventory.pageCount}`,
    `- Frames: ${inventory.frameCount}`,
    `- Components / instances: ${inventory.componentCount}`,
    '',
    '## Components (by name)',
    '',
    componentNames.length ? componentNames.map((n) => `- ${n}`).join('\n') : '_No obvious component-named layers found._',
    '',
    '## Color tokens',
    '',
    colors.length ? colors.join('\n') : '_No color tokens lifted._',
    '',
    ...(variables && variables.length ? [
      '## Variables',
      '',
      ...variables.slice(0, MAX_CONTEXT_VARIABLES).map((v) => `- \`${v.name}\` (${v.type}) = \`${JSON.stringify(v.value)}\`${v.themed ? ' — themed' : ''}`),
      '',
    ] : []),
    '## Type',
    '',
    fonts.length ? fonts.join('\n') : '_No fonts referenced._',
    '',
  ];
  if (inventory.warnings.length) {
    lines.push('## Decode notes', '', ...inventory.warnings.map((w) => `- ${w}`), '');
  }
  if (notes && notes.trim()) {
    lines.push('## Author notes', '', notes.trim(), '');
  }
  return lines.join('\n');
}

function buildSuggestedPrompt(
  format: SnapshotFormat,
  label: string,
  inventory: FigmaInventory,
  contextPath: string,
  thumbnailPath: string | undefined,
  notes: string | undefined,
): string {
  const parts: string[] = [
    `I imported the ${format.kind} file "${label}". The decoded design snapshot is in \`${path.dirname(contextPath)}/\` — read \`${contextPath}\` first for the inventory, tokens, and components.`,
    thumbnailPath
      ? `Use \`${thumbnailPath}\` as the visual ground truth and \`figma/assets/\` for any embedded logos/icons (don't redraw them).`
      : '',
    inventory.decoded
      ? 'Build a clean, responsive webpage that reproduces this design, binding every screen to the real tokens, type, and spacing from `figma/tokens.json` — semantic HTML, not absolute-positioned layers.'
      : 'The node tree did not fully decode; rebuild the page from the preview and assets, matching the colors and type you can see.',
  ];
  if (notes && notes.trim()) parts.push(`Author notes: ${notes.trim()}`);
  return parts.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

async function writeJson(file: string, value: unknown): Promise<void> {
  await fsp.writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function detectImageExt(bytes: Uint8Array): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'gif';
  if (
    bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'webp';
  // SVG / XML text starts with '<' (optionally a BOM/whitespace).
  for (let i = 0; i < Math.min(bytes.length, 8); i++) {
    const c = bytes[i];
    if (c === 0x3c) return 'svg';
    if (c !== 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d && c !== 0xef && c !== 0xbb && c !== 0xbf) break;
  }
  return 'bin';
}

// Re-export so the OAuth path (`figma-extract`) and callers can reference the
// node shape from one figma module surface.
export type { FigmaApiNode };
