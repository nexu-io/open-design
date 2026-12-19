// Offline Pencil (`.pen`) decoder.
//
// A `.pen` file is UTF-8 JSON (https://docs.pen.dev/for-developers/the-pen-format).
// This module rebuilds it as the REST `FigmaApiNode` tree that `fig-decode.ts`
// produces for `.fig`, so the import writes the same `figma/` snapshot and
// everything downstream reads one shape. Positions in `.pen` are relative to
// the parent; they are composed into absolute boxes here. `$variables` are
// resolved against the document's default theme and any `theme` set on a
// subtree. Component refs are inlined from their definition.

import type { FigmaApiNode } from '../plugins/atoms/figma-extract.js';

type PenNode = Record<string, unknown> & { id?: unknown; type?: unknown; children?: unknown };
type PenTheme = Record<string, string>;
type ThemedValue = { value: unknown; theme?: PenTheme };
type FigmaFill = NonNullable<FigmaApiNode['fills']>[number];

export interface PenVariable {
  name: string;
  type: string;
  /** Value under the document's default theme. */
  value: unknown;
  /** Every themed value, when the variable has more than one. */
  themed?: ThemedValue[];
}

export interface PenDecodeResult {
  document: FigmaApiNode;
  variables: PenVariable[];
  fonts: Array<{ family: string; styles: string[] }>;
  unsupportedNodes: Array<{ id: string; type: string; reason: string }>;
  warnings: string[];
  decoded: true;
  nodeCount: number;
  /** The document's `version` field, when present. */
  version: string | null;
}

/** `.pen` node type → REST node type. Anything else is kept and reported. */
const NODE_TYPES: Record<string, string> = {
  frame: 'FRAME',
  group: 'GROUP',
  rectangle: 'RECTANGLE',
  ellipse: 'ELLIPSE',
  polygon: 'REGULAR_POLYGON',
  path: 'VECTOR',
  icon: 'VECTOR',
  text: 'TEXT',
  note: 'STICKY',
  variants: 'COMPONENT_SET',
  script: 'EMBED',
  browser: 'EMBED',
};

/** Non-solid `.pen` fill kinds, named the way the REST API names paint types. */
const PAINT_TYPES: Record<string, string> = {
  image: 'IMAGE',
  shader: 'SHADER',
  mesh_gradient: 'MESH_GRADIENT',
};

/** Keys a ref uses for itself rather than as overrides of its component. */
const REF_OWN_KEYS = new Set(['type', 'ref', 'descendants', 'variant', 'children']);

const MAX_NODES = 100_000;
const MAX_VARIABLE_DEPTH = 8;
const ROOT_ID = '0:0';

export function isPenDocument(bytes: Uint8Array, filename = ''): boolean {
  if (filename.toLowerCase().endsWith('.pen')) return true;
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
  // '{', or a leading `//` or `/*` comment, which the format allows.
  return bytes[i] === 0x7b || (bytes[i] === 0x2f && (bytes[i + 1] === 0x2f || bytes[i + 1] === 0x2a));
}

export function decodePenFile(bytes: Uint8Array): PenDecodeResult {
  const doc = parseDocument(bytes);
  const warnings: string[] = [];
  const unsupportedNodes: PenDecodeResult['unsupportedNodes'] = [];
  const fonts = new Map<string, Set<string>>();
  const variableDefs = isRecord(doc.variables) ? doc.variables : {};
  const defaultTheme = defaultThemeOf(doc.themes);
  const definitions = new Map<string, PenNode>();
  const topLevel = asNodes(doc.children);
  for (const node of topLevel) indexDefinitions(node, definitions);
  let nodeCount = 0;

  const warn = (message: string) => {
    if (!warnings.includes(message)) warnings.push(message);
  };

  function resolve(raw: unknown, theme: PenTheme, depth = 0): unknown {
    if (typeof raw !== 'string' || !raw.startsWith('$')) return raw;
    const name = raw.slice(1);
    const def = variableDefs[name] ?? variableDefs[raw];
    if (!isRecord(def)) {
      warn(`undefined variable ${raw}`);
      return undefined;
    }
    if (depth >= MAX_VARIABLE_DEPTH) {
      warn(`variable ${raw} nests too deeply`);
      return undefined;
    }
    return resolve(pickThemed(def.value, theme), theme, depth + 1);
  }

  function solidFill(raw: unknown, theme: PenTheme): FigmaFill | undefined {
    const color = parseHex(resolve(raw, theme));
    return color ? { type: 'SOLID', color } : undefined;
  }

  function paints(raw: unknown, theme: PenTheme): FigmaFill[] {
    const out: FigmaFill[] = [];
    for (const fill of Array.isArray(raw) ? raw : raw == null ? [] : [raw]) {
      if (!isRecord(fill)) {
        const solid = solidFill(fill, theme);
        if (solid) out.push(solid);
        continue;
      }
      const visible = resolve(fill.enabled, theme) !== false;
      if (fill.type === 'color') {
        const solid = solidFill(fill.color, theme);
        if (solid) out.push({ ...solid, visible });
      } else if (fill.type === 'gradient') {
        const kind = typeof fill.gradientType === 'string' ? fill.gradientType : 'linear';
        out.push({ type: `GRADIENT_${kind.toUpperCase()}`, visible });
      } else if (typeof fill.type === 'string') {
        out.push({ type: PAINT_TYPES[fill.type] ?? fill.type.toUpperCase(), visible });
      }
    }
    return out;
  }

  function size(raw: unknown, theme: PenTheme): number | undefined {
    const value = resolve(raw, theme);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      // `fit_content(120)` / `fill_container(80)`: the fallback is the only
      // number a static import can know.
      const fallback = /\(\s*(-?\d+(?:\.\d+)?)\s*\)$/.exec(value);
      if (fallback) return Number(fallback[1]);
    }
    return undefined;
  }

  function convert(
    node: PenNode,
    ctx: {
      origin: { x: number; y: number } | null;
      parentFlex: boolean;
      theme: PenTheme;
      idPrefix: string;
      overrides: Map<string, PenNode>;
      relPrefix: string;
      refStack: string[];
    },
  ): FigmaApiNode | null {
    if (nodeCount >= MAX_NODES) {
      warn(`stopped after ${MAX_NODES} nodes`);
      return null;
    }
    const localId = typeof node.id === 'string' ? node.id : `node-${nodeCount}`;
    const relPath = ctx.relPrefix ? `${ctx.relPrefix}/${localId}` : localId;
    const override = ctx.relPrefix ? ctx.overrides.get(relPath) : undefined;
    if (override) {
      // An override with a `type` replaces the node; otherwise it patches it.
      node = override.type !== undefined ? { ...override, id: localId } : { ...node, ...override, id: localId };
    }
    const penType = typeof node.type === 'string' ? node.type : 'unknown';
    const id = `${ctx.idPrefix}${localId}`;
    const theme = isRecord(node.theme) ? { ...ctx.theme, ...(node.theme as PenTheme) } : ctx.theme;

    if (penType === 'ref') return convertRef(node, id, relPath, ctx);

    nodeCount += 1;
    const type = node.reusable === true || (isRecord(node.reusable) && penType !== 'variants')
      ? 'COMPONENT'
      : NODE_TYPES[penType];
    const out: FigmaApiNode = {
      id,
      name: typeof node.name === 'string' ? node.name : penType,
      type: type ?? penType.toUpperCase(),
    };
    if (!type) unsupportedNodes.push({ id, type: penType, reason: 'unknown .pen node type' });
    if (resolve(node.enabled, theme) === false) out.visible = false;

    // x/y are relative to the parent's top-left corner and ignored when the
    // parent lays its children out with flex. Without a layout engine those
    // children have no knowable position, so they get no box.
    const placedByFlex = ctx.parentFlex && node.layoutPosition !== 'absolute';
    const x = (ctx.origin?.x ?? 0) + (num(resolve(node.x, theme)) ?? 0);
    const y = (ctx.origin?.y ?? 0) + (num(resolve(node.y, theme)) ?? 0);
    const width = size(node.width, theme);
    const height = size(node.height, theme);
    const origin = ctx.origin && !placedByFlex ? { x, y } : null;
    if (origin && width !== undefined && height !== undefined) {
      out.absoluteBoundingBox = { x, y, width, height };
    }

    const fills = penType === 'note' ? paints(node.color, theme) : paints(node.fill, theme);
    if (fills.length) out.fills = fills;
    const strokes = paints(node.stroke, theme);
    if (strokes.length) out.strokes = strokes;
    const radius = num(resolve(node.cornerRadius, theme));
    if (radius !== undefined) out.cornerRadius = radius;

    if (penType === 'text' || penType === 'note') {
      const content = resolve(node.content, theme);
      out.characters = typeof content === 'string' ? content : '';
    }
    if (penType === 'text') {
      const family = resolve(node.fontFamily, theme);
      const weight = resolve(node.fontWeight, theme);
      const style = `${typeof weight === 'string' || typeof weight === 'number' ? weight : 'normal'}${node.fontStyle === 'italic' ? ' Italic' : ''}`;
      const key = typeof family === 'string' && family ? family : 'Inter';
      if (!fonts.has(key)) fonts.set(key, new Set());
      fonts.get(key)!.add(style);
    }

    const isFlex = penType === 'frame' || penType === 'variants'
      ? (node.layout ?? 'horizontal') !== 'none'
      : false;
    // A component's own subtree may not instantiate the component again.
    const refStack = out.type === 'COMPONENT' || penType === 'variants' ? [...ctx.refStack, localId] : ctx.refStack;
    const children: FigmaApiNode[] = [];
    for (const child of asNodes(node.children)) {
      const converted = convert(child, { ...ctx, origin, parentFlex: isFlex, theme, refStack });
      if (converted) children.push(converted);
    }
    if (children.length) out.children = children;
    return out;
  }

  function convertRef(
    node: PenNode,
    id: string,
    relPath: string,
    ctx: Parameters<typeof convert>[1],
  ): FigmaApiNode | null {
    // A reusable component may itself be a ref, so follow the chain down to
    // the concrete node it instantiates. Every component is recorded before it
    // is followed, so a chain that loops ends here as a placeholder.
    const layers: PenNode[] = [node];
    const componentIds: string[] = [];
    let definition: PenNode;
    for (let link = node; ;) {
      const target = typeof link.ref === 'string' ? link.ref : '';
      const found = selectVariant(definitions.get(target), link.variant);
      const componentId = typeof found?.id === 'string' ? found.id : target;
      if (!found || ctx.refStack.includes(componentId) || componentIds.includes(componentId)) {
        nodeCount += 1;
        warn(found
          ? `ref ${id} forms a cycle through ${componentId}`
          : `ref ${id} points to missing component ${target}`);
        const placeholderId = componentIds[0] ?? componentId;
        return { id, name: typeof node.name === 'string' ? node.name : placeholderId, type: 'INSTANCE', componentId: placeholderId };
      }
      componentIds.push(componentId);
      if (found.type !== 'ref') {
        definition = found;
        break;
      }
      layers.push(found);
      link = found;
    }

    // Layers apply innermost first, so the instance's own properties, theme
    // and `descendants` win over those of the components it passes through.
    // Overrides addressed to this instance from an enclosing one apply last.
    const merged: PenNode = { ...definition };
    let componentTheme: PenTheme = isRecord(definition.theme) ? { ...(definition.theme as PenTheme) } : {};
    const overrides = new Map<string, PenNode>();
    const addOverride = (path: string, patch: PenNode) => overrides.set(path, composeOverride(overrides.get(path), patch));
    for (const layer of [...layers].reverse()) {
      for (const [key, value] of Object.entries(layer)) {
        if (!REF_OWN_KEYS.has(key)) merged[key] = value;
      }
      if (isRecord(layer.theme)) componentTheme = { ...componentTheme, ...(layer.theme as PenTheme) };
      if (isRecord(layer.descendants)) {
        for (const [key, value] of Object.entries(layer.descendants)) {
          if (isRecord(value)) addOverride(`${relPath}/${key}`, value as PenNode);
        }
      }
    }
    for (const [key, value] of ctx.overrides) {
      if (key.startsWith(`${relPath}/`)) addOverride(key, value);
    }
    merged.reusable = false;
    merged.type = definition.type;
    merged.theme = componentTheme;

    const out = convert({ ...merged, children: undefined }, { ...ctx, overrides: new Map(), relPrefix: '' });
    if (!out) return null;
    out.id = id;
    out.type = 'INSTANCE';
    out.componentId = componentIds[0]!;

    const box = out.absoluteBoundingBox;
    const childOrigin = box ? { x: box.x, y: box.y } : null;
    const isFlex = definition.type === 'frame' ? (merged.layout ?? 'horizontal') !== 'none' : false;
    const children: FigmaApiNode[] = [];
    for (const child of asNodes(definition.children)) {
      const converted = convert(child, {
        origin: childOrigin,
        parentFlex: isFlex,
        theme: { ...ctx.theme, ...componentTheme },
        idPrefix: `${id}/`,
        overrides,
        relPrefix: relPath,
        refStack: [...ctx.refStack, ...componentIds],
      });
      if (converted) children.push(converted);
    }
    if (children.length) out.children = children;
    else delete out.children;
    return out;
  }

  const root = { x: 0, y: 0 };
  const baseCtx = {
    origin: root,
    parentFlex: false,
    theme: defaultTheme,
    idPrefix: '',
    overrides: new Map<string, PenNode>(),
    relPrefix: '',
    refStack: [] as string[],
  };
  const hasPages = topLevel.some((node) => node.type === 'page');
  const pages = hasPages ? topLevel.filter((node) => node.type === 'page') : [{ type: 'page', id: 'page-1', name: 'Page 1', children: topLevel }];
  const canvases: FigmaApiNode[] = pages.map((page, index) => {
    const children: FigmaApiNode[] = [];
    for (const child of asNodes(page.children)) {
      const converted = convert(child, baseCtx);
      if (converted) children.push(converted);
    }
    const canvas: FigmaApiNode = {
      id: typeof page.id === 'string' ? page.id : `page-${index + 1}`,
      name: typeof page.name === 'string' ? page.name : `Page ${index + 1}`,
      type: 'CANVAS',
    };
    if (children.length) canvas.children = children;
    return canvas;
  });

  return {
    document: { id: ROOT_ID, name: 'Document', type: 'DOCUMENT', children: canvases },
    variables: listVariables(variableDefs, defaultTheme, resolve),
    fonts: [...fonts.entries()].map(([family, styles]) => ({ family, styles: [...styles].sort() })),
    unsupportedNodes,
    warnings,
    decoded: true,
    nodeCount: nodeCount + canvases.length + 1,
    version: typeof doc.version === 'string' ? doc.version : null,
  };
}

function parseDocument(bytes: Uint8Array): PenNode {
  let parsed: unknown;
  try {
    parsed = JSON.parse(blankJsonComments(new TextDecoder('utf-8', { ignoreBOM: false }).decode(bytes)));
  } catch (error) {
    throw new Error(`not a valid .pen document: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.children)) {
    throw new Error('not a valid .pen document: expected a JSON object with a children array');
  }
  return parsed as PenNode;
}

/** The format allows JSON comments. Replace each `//` and block comment
 *  outside a string with spaces, so `JSON.parse` sees everything else at the
 *  same offset and still rejects malformed input. An unterminated block
 *  comment is left in place for `JSON.parse` to reject. */
function blankJsonComments(text: string): string {
  let out = '';
  let copied = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i += 1;
    } else if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const line = text[i + 1] === '/';
      const close = line ? text.indexOf('\n', i) : text.indexOf('*/', i + 2);
      if (!line && close === -1) break;
      const end = close === -1 ? text.length : line ? close : close + 2;
      out += text.slice(copied, i) + text.slice(i, end).replace(/[^\n]/g, ' ');
      copied = i = end;
    } else {
      i += 1;
    }
  }
  return out + text.slice(copied);
}

/** One descendant override applied over another, as the format nests them: a
 *  patch with a `type` replaces the node, any other patch updates the
 *  properties the earlier override left. */
function composeOverride(earlier: PenNode | undefined, patch: PenNode): PenNode {
  return earlier && patch.type === undefined ? { ...earlier, ...patch } : patch;
}

function indexDefinitions(node: PenNode, out: Map<string, PenNode>): void {
  if (typeof node.id === 'string') out.set(node.id, node);
  for (const child of asNodes(node.children)) indexDefinitions(child, out);
}

/** For a `variants` node, the child whose `reusable` axes match the selection;
 *  axes the selection leaves out take their first value. */
function selectVariant(definition: PenNode | undefined, selection: unknown): PenNode | undefined {
  if (!definition || definition.type !== 'variants' || !isRecord(definition.reusable)) return definition;
  const wanted: PenTheme = {};
  for (const [axis, values] of Object.entries(definition.reusable)) {
    const picked = isRecord(selection) ? selection[axis] : undefined;
    if (typeof picked === 'string') wanted[axis] = picked;
    else if (Array.isArray(values) && typeof values[0] === 'string') wanted[axis] = values[0];
  }
  return asNodes(definition.children).find((child) => (
    isRecord(child.reusable) && Object.entries(wanted).every(([axis, value]) => (child.reusable as PenTheme)[axis] === value)
  )) ?? definition;
}

function listVariables(
  defs: Record<string, unknown>,
  theme: PenTheme,
  resolve: (raw: unknown, theme: PenTheme) => unknown,
): PenVariable[] {
  return Object.entries(defs)
    .filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]))
    .map(([rawName, def]) => {
      const name = rawName.replace(/^\$/, '');
      const variable: PenVariable = {
        name,
        type: typeof def.type === 'string' ? def.type : 'unknown',
        value: resolve(pickThemed(def.value, theme), theme),
      };
      if (Array.isArray(def.value)) variable.themed = def.value as ThemedValue[];
      return variable;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The last themed value whose theme the active theme satisfies. */
function pickThemed(value: unknown, theme: PenTheme): unknown {
  if (!Array.isArray(value)) return value;
  let picked: unknown;
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const required = isRecord(entry.theme) ? entry.theme : {};
    if (Object.entries(required).every(([axis, wanted]) => theme[axis] === wanted)) picked = entry.value;
  }
  return picked;
}

function defaultThemeOf(themes: unknown): PenTheme {
  const theme: PenTheme = {};
  if (!isRecord(themes)) return theme;
  for (const [axis, values] of Object.entries(themes)) {
    if (Array.isArray(values) && typeof values[0] === 'string') theme[axis] = values[0];
  }
  return theme;
}

function parseHex(value: unknown): { r: number; g: number; b: number; a: number } | undefined {
  if (typeof value !== 'string') return undefined;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim())?.[1];
  if (!hex) return undefined;
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  const channel = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
  return { r: channel(0), g: channel(2), b: channel(4), a: full.length === 8 ? channel(6) : 1 };
}

function asNodes(value: unknown): PenNode[] {
  return Array.isArray(value) ? value.filter(isRecord) as PenNode[] : [];
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
