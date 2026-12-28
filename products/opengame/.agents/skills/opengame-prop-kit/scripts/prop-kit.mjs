#!/usr/bin/env node
/**
 * OpenGame 3D prop-kit CLI for `.agents/skills/opengame-prop-kit`.
 * Mode A contributor workflow: scaffold `.forma` blueprints, compile `.glb` +
 * 512px 4-view PNG previews via local `forma-3d`, verify parameter bounds and
 * semantic-slot contracts, render labeled QA contact sheets, and sync
 * `templates/game-kits/props/manifest.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { inspectGlb } from '../../../../scripts/game-glb-inspect.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '../../../..');

export const ALLOWED_SLOTS = Object.freeze([
  'primary',
  'secondary',
  'trim',
  'accent',
  'emissive',
  'glass',
]);
const ALLOWED_SLOT_SET = new Set(ALLOWED_SLOTS);
const SLUG_RE = /^[a-z0-9][a-z0-9_-]*$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DEFAULT_MAX_BYTES = 350_000;
const GROUNDING_EPSILON = 0.03;

function getPropsRoot(flags = {}) {
  if (flags['props-root']) return path.resolve(flags['props-root']);
  return path.join(DEFAULT_REPO_ROOT, 'templates', 'game-kits', 'props');
}

function usage() {
  console.log(`Usage:
  node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs init --category <cat> --name <name> --title "<Title>" [--desc "<Desc>"] [--tags a,b] [--force]
  node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs build (--id <cat>/<name>[,...] | --all) [--size 512] [--skip-param-bounds] [--offline]
  node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs sync [--id <cat>/<name>[,...]] [--tags a,b]
  node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs check [--id <cat>/<name>[,...]] [--max-bytes ${DEFAULT_MAX_BYTES}] [--json]
  node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs sheet --out <sheet.png> [--ids <cat>/<name>,...] [--cols 4]
`);
}

export function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i++;
    }
  }
  return flags;
}

/**
 * Parse a numeric flag that must carry an explicit value.
 * `parseFlags` turns a valueless flag into boolean `true`, and `Number(true)` is `1`, so
 * silently coercing it would accept `build --size` or `sheet --cols` as `1`.
 */
export function parsePositiveIntFlag(raw, fallback, flagName, { min = 1, max = Infinity } = {}) {
  if (raw === undefined || raw === null) return fallback;
  const hint = Number.isFinite(max) ? `an integer ${min}..${max}` : `a positive integer >= ${min}`;
  if (typeof raw === 'boolean') {
    throw new Error(`Invalid ${flagName}: missing value. Expected ${hint}.`);
  }
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`Invalid ${flagName} "${text}": expected ${hint}.`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${flagName} "${text}": expected ${hint}.`);
  }
  return value;
}

export function validateSlug(value, label) {
  if (typeof value !== 'string' || !SLUG_RE.test(value)) {
    throw new Error(`Invalid ${label} "${value}". Must match ${SLUG_RE} (lowercase letters, digits, _, -).`);
  }
  return value;
}

export function parseAssetId(rawId) {
  const parts = String(rawId || '').trim().split('/');
  if (parts.length !== 2) {
    throw new Error(`Invalid asset id "${rawId}". Expected "<category>/<name>".`);
  }
  return {
    category: validateSlug(parts[0], 'category'),
    name: validateSlug(parts[1], 'name'),
    id: `${parts[0]}/${parts[1]}`,
  };
}

function isWithinDir(baseDir, candidate) {
  const rel = path.relative(baseDir, candidate);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function resolveInside(baseDir, relativePath) {
  const realBase = fs.realpathSync(baseDir);
  const resolved = path.resolve(realBase, relativePath);
  if (!isWithinDir(realBase, resolved)) {
    throw new Error(`Path escapes allowed directory: ${relativePath}`);
  }
  // Walk every path segment under realBase with lstatSync so neither live nor dangling symlinks can slip through.
  const relSegments = path.relative(realBase, resolved).split(path.sep).filter(Boolean);
  let cursor = realBase;
  for (const seg of relSegments) {
    cursor = path.join(cursor, seg);
    let st = null;
    try {
      st = fs.lstatSync(cursor);
    } catch (error) {
      if (error?.code === 'ENOENT') break;
      throw error;
    }
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link inside props catalog: ${relativePath}`);
    }
  }
  return resolved;
}

export function parseBlueprintMeta(source) {
  let title = '';
  let description = '';
  let movableNodes = [];
  let tags = [];
  let featured = null;
  let license = '';
  const params = [];

  for (const rawLine of String(source).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('# @title:')) {
      title = line.slice('# @title:'.length).trim();
    } else if (line.startsWith('# @desc:')) {
      description = line.slice('# @desc:'.length).trim();
    } else if (line.startsWith('# @featured:')) {
      const raw = line.slice('# @featured:'.length).trim().toLowerCase();
      if (raw === 'true' || raw === 'false') featured = raw === 'true';
    } else if (line.startsWith('# @license:')) {
      license = line.slice('# @license:'.length).trim();
    } else if (line.startsWith('# @movable:')) {
      movableNodes = line
        .slice('# @movable:'.length)
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    } else if (line.startsWith('# @tags:')) {
      tags = line
        .slice('# @tags:'.length)
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
    } else if (line.startsWith('# @param ')) {
      const body = line.slice('# @param '.length).trim();
      const parts = body.split('|').map(p => p.trim());
      const eq = parts[0].indexOf('=');
      if (eq <= 0) continue;
      const name = parts[0].slice(0, eq).trim();
      const rawDefault = parts[0].slice(eq + 1).trim();
      const num = Number(rawDefault);
      params.push({
        name,
        default: /^-?\d+(?:\.\d+)?$/.test(rawDefault) && Number.isFinite(num) ? num : rawDefault,
        range: parts[1] ?? '',
        label: parts[2] ?? name,
      });
    }
  }

  return { title, description, movableNodes, tags, featured, license, params };
}

export function parseParamRange(rangeText) {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(rangeText || ''));
  if (!match) return null;
  const min = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return null;
  return { min, max };
}

/** Reduce declared parameters to the fields the manifest must mirror exactly. */
export function normalizeParams(params) {
  if (!Array.isArray(params)) return [];
  return params.map(param => ({
    name: String(param?.name ?? ''),
    default: param?.default ?? null,
    range: String(param?.range ?? ''),
    label: String(param?.label ?? ''),
  }));
}

function describeParamDiff(manifestParams, blueprintParams) {
  const diffs = [];
  const total = Math.max(manifestParams.length, blueprintParams.length);
  for (let i = 0; i < total; i++) {
    const fromManifest = manifestParams[i];
    const fromBlueprint = blueprintParams[i];
    if (!fromManifest || !fromBlueprint) {
      const only = fromManifest ?? fromBlueprint;
      const source = fromManifest ? 'manifest' : 'blueprint';
      diffs.push(`param "${only.name}" only in ${source}`);
      continue;
    }
    const differing = ['name', 'default', 'range', 'label'].filter(
      field => JSON.stringify(fromManifest[field]) !== JSON.stringify(fromBlueprint[field]),
    );
    if (differing.length === 0) continue;
    diffs.push(
      `param "${fromBlueprint.name}" ${differing.map(
        field => `${field}: manifest=${JSON.stringify(fromManifest[field])} blueprint=${JSON.stringify(fromBlueprint[field])}`,
      ).join(', ')}`,
    );
  }
  return diffs.join('; ') || 'no parameter metadata';
}

export function applyParamOverridesWithStats(source, overrides) {
  const replaced = new Set();
  const lines = String(source).split(/\r?\n/);
  const out = lines.map(line => {
    const m = /^([a-zA-Z_][a-zA-Z0-9_]*)(\s*=(?!=)\s*)([^#\n]*?)(\s*(?:#.*)?)$/.exec(line);
    if (!m) return line;
    const [, varName, eq, , trailing] = m;
    if (!Object.prototype.hasOwnProperty.call(overrides, varName) || replaced.has(varName)) return line;
    replaced.add(varName);
    return `${varName}${eq}${overrides[varName]}${trailing}`;
  });
  return { source: out.join('\n'), replaced };
}

export function applyParamOverrides(source, overrides) {
  return applyParamOverridesWithStats(source, overrides).source;
}

const MAX_URI_IN_MESSAGE = 120;

function truncateUri(uri) {
  return uri.length > MAX_URI_IN_MESSAGE ? `${uri.slice(0, MAX_URI_IN_MESSAGE)}...` : uri;
}

function collectExternalUris(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectExternalUris(item, out);
    return out;
  }
  for (const [key, val] of Object.entries(node)) {
    if ((key === 'uri' || key === 'url') && typeof val === 'string' && val.trim()) {
      const trimmed = val.trim();
      // GLB-embedded payloads (buffers, textures) are self-contained, not external references.
      if (/^data:/i.test(trimmed)) continue;
      out.push(truncateUri(trimmed));
    } else if (val && typeof val === 'object') {
      collectExternalUris(val, out);
    }
  }
  return out;
}

export function readGlbJsonNames(bytes) {
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error('Invalid GLB header');
  }
  const jsonLen = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + jsonLen).toString('utf8').trim());
  const nodes = [...new Set((doc.nodes ?? []).map(n => n.name ?? '').filter(Boolean))];
  const rawMaterials = Array.isArray(doc.materials) ? doc.materials : [];
  const unnamedMaterialCount = rawMaterials.filter(m => !m || typeof m.name !== 'string' || !m.name.trim()).length;
  const materials = [...new Set(rawMaterials.map(m => (typeof m?.name === 'string' ? m.name.trim() : '')).filter(Boolean))];
  const externalUris = collectExternalUris(doc);
  return { nodes, materials, unnamedMaterialCount, externalUris, doc };
}

export function validateGlbContract(glbBytes, meta, { maxBytes = DEFAULT_MAX_BYTES } = {}) {
  const errors = [];
  const warnings = [];
  const inspected = inspectGlb(glbBytes);
  const { nodes, materials, unnamedMaterialCount, externalUris } = readGlbJsonNames(glbBytes);

  if (unnamedMaterialCount > 0) {
    errors.push(`GLB contains ${unnamedMaterialCount} unnamed material(s) (every material must use a canonical semantic slot)`);
  }
  const badMaterials = materials.filter(m => !ALLOWED_SLOT_SET.has(m));
  if (badMaterials.length > 0) {
    errors.push(`non-standard material slots: ${badMaterials.join(', ')} (allowed: ${ALLOWED_SLOTS.join(', ')})`);
  }
  if (materials.length === 0) {
    errors.push('GLB declares zero named materials');
  }
  if (inspected.materials?.blendMaterials?.length) {
    errors.push(`disallowed alpha blend materials: ${inspected.materials.blendMaterials.join(', ')}`);
  }
  if (externalUris.length > 0) {
    errors.push(`external URIs not allowed: ${externalUris.join(', ')}`);
  }
  const minY = inspected.bounds?.minY;
  if (typeof minY !== 'number' || Math.abs(minY) > GROUNDING_EPSILON) {
    errors.push(`model is not grounded at minY=0 (got minY=${minY})`);
  }
  if (inspected.totalBytes > maxBytes) {
    errors.push(`GLB size ${inspected.totalBytes} exceeds limit ${maxBytes} bytes`);
  } else if (inspected.totalBytes > 200_000) {
    warnings.push(`GLB size ${Math.round(inspected.totalBytes / 1024)} KB (>200 KB soft target)`);
  }
  for (const movable of meta.movableNodes ?? []) {
    if (!nodes.includes(movable)) {
      errors.push(`declared @movable node "${movable}" missing from GLB nodes [${nodes.join(', ')}]`);
    }
  }

  return { inspected, nodes, materials, errors, warnings };
}

function defaultTagsFor(category, name, title) {
  const tokens = new Set([category, ...name.split(/[_-]+/), ...String(title || '').toLowerCase().split(/[^a-z0-9]+/)]);
  return [...tokens].filter(t => t.length >= 2).sort();
}

function buildStarterBlueprint({ title, desc, tags }) {
  const tagLine = tags.length > 0 ? `# @tags: ${tags.join(', ')}\n` : '';
  return `# @title: ${title}
# @desc: ${desc}
# @movable: top_beacon
# @param body_h = 1.20 | 0.8..1.8 | Main body height (m)
# @param base_w = 0.90 | 0.6..1.3 | Base footprint width (m)
${tagLine}body_h = 1.20
base_w = 0.90

# Grounded structural base (z0=0 exports as Y-up minY=0 in GLB)
base = box(base_w, base_w, 0.24) | bevel("top_rim", 0.04, segs=2) | align_z0(0)
  | mat("secondary", color=(0.30, 0.34, 0.42), metallic=0.55, roughness=0.42)

# Primary body hull
body = box(base_w*0.76, base_w*0.76, body_h) | bevel("top_rim", 0.05, segs=2) | align_z0(0.22)
  | mat("primary", color=(0.86, 0.89, 0.93), metallic=0.28, roughness=0.36)

# Decorative trim frame
trim_band = box(base_w*0.84, base_w*0.84, 0.12) | align_z0(0.22 + body_h*0.55)
  | mat("trim", color=(0.20, 0.23, 0.28), metallic=0.82, roughness=0.28)

# Accent corner stripes
accent_fin = box(base_w*0.88, 0.14, body_h*0.42) | align_z0(0.22 + body_h*0.18)
  | mat("accent", color=(0.94, 0.38, 0.18), metallic=0.22, roughness=0.34)

# Movable glowing top beacon
top_beacon = cyl(base_w*0.18, 0.28, segs=12) | align_z0(0.22 + body_h)
  | mat("emissive", color=(0.20, 0.90, 1.00), metallic=0.05, roughness=0.14)
`;
}

export function runInit(flags) {
  const propsRoot = getPropsRoot(flags);
  const category = validateSlug(flags.category, 'category');
  const name = validateSlug(flags.name, 'name');
  const title = String(flags.title || '').trim();
  if (!title) throw new Error('Missing required --title "<Human readable title>"');
  const desc = String(flags.desc || `${title} parametric semantic white-box prop`).trim();
  const tags = flags.tags
    ? String(flags.tags).split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    : defaultTagsFor(category, name, title);

  const relBlueprint = path.join('blueprints', category, `${name}.forma`);
  const target = resolveInside(propsRoot, relBlueprint);
  if (fs.existsSync(target) && !flags.force) {
    throw new Error(`Blueprint already exists: ${relBlueprint} (pass --force to overwrite)`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buildStarterBlueprint({ title, desc, tags }), 'utf8');
  console.log(`Created blueprint: ${path.relative(process.cwd(), target)}`);
  return { id: `${category}/${name}`, blueprintPath: target };
}

function invokeFormaMcp(messages, { offline = false } = {}) {
  const customCmd = process.env.FORMA_CMD;
  const cmd = customCmd ? customCmd : 'npx';
  const args = customCmd
    ? ['mcp']
    : [...(offline ? ['--offline'] : []), '-y', 'forma-3d', 'mcp'];
  const stdin = `${messages.map(m => JSON.stringify(m)).join('\n')}\n`;
  const res = spawnSync(cmd, args, {
    input: stdin,
    encoding: 'utf8',
    timeout: 45_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (res.status !== 0 && !res.stdout.trim()) {
    throw new Error(`forma-3d mcp exited with ${res.status}: ${res.stderr.trim()}`);
  }
  const responses = new Map();
  for (const line of res.stdout.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined) responses.set(msg.id, msg);
    } catch {
      // Ignore non-JSON stderr/banner lines if any leak onto stdout.
    }
  }
  return { responses, stderr: res.stderr };
}

function assertMcpOk(resp, label) {
  if (!resp) throw new Error(`${label}: missing MCP response`);
  if (resp.error) throw new Error(`${label}: ${JSON.stringify(resp.error)}`);
  if (resp.result?.isError) {
    const msg = (resp.result.content ?? []).map(c => c.text).join('\n');
    throw new Error(`${label}: ${msg || 'MCP tool error'}`);
  }
  const text = (resp.result?.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  return text;
}

function listBlueprintIds(propsRoot) {
  const bpRoot = path.join(propsRoot, 'blueprints');
  if (!fs.existsSync(bpRoot)) return [];
  if (fs.lstatSync(bpRoot).isSymbolicLink()) {
    throw new Error('Refusing symbolic link at blueprints directory');
  }
  const ids = [];
  for (const cat of fs.readdirSync(bpRoot).sort()) {
    const catDir = path.join(bpRoot, cat);
    const catStat = fs.lstatSync(catDir);
    if (catStat.isSymbolicLink() || !catStat.isDirectory()) continue;
    for (const file of fs.readdirSync(catDir).sort()) {
      if (!file.endsWith('.forma')) continue;
      const fileStat = fs.lstatSync(path.join(catDir, file));
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
      ids.push(`${cat}/${file.slice(0, -'.forma'.length)}`);
    }
  }
  return ids;
}

export function runBuild(flags) {
  const propsRoot = getPropsRoot(flags);
  const size = parsePositiveIntFlag(flags.size, 512, '--size', { min: 128, max: 2048 });
  const targetIds = flags.all
    ? listBlueprintIds(propsRoot)
    : String(flags.id || '').split(',').map(s => s.trim()).filter(Boolean);
  if (targetIds.length === 0) {
    throw new Error('Specify --id <category>/<name>[,...] or --all');
  }

  const failures = [];
  for (const rawId of targetIds) {
    const { category, name, id } = parseAssetId(rawId);
    const bpPath = resolveInside(propsRoot, path.join('blueprints', category, `${name}.forma`));
    if (!fs.existsSync(bpPath)) {
      failures.push(`${id}: blueprint not found (${bpPath})`);
      continue;
    }
    const source = fs.readFileSync(bpPath, 'utf8');
    const meta = parseBlueprintMeta(source);
    const glbOut = resolveInside(propsRoot, path.join('glb', category, `${name}.glb`));
    const pngOut = resolveInside(propsRoot, path.join('previews', category, `${name}.png`));
    fs.mkdirSync(path.dirname(glbOut), { recursive: true });
    fs.mkdirSync(path.dirname(pngOut), { recursive: true });

    const msgs = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'opengame-prop-kit', version: '1.0' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'eval', arguments: { code: source, strict: true } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'export', arguments: { path: glbOut, scene: true } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'export', arguments: { path: pngOut, scene: true, size } } },
    ];

    let nextId = 5;
    const boundChecks = [];
    const missingParams = [];
    const malformedRanges = [];
    if (!flags['skip-param-bounds']) {
      for (const param of meta.params) {
        const range = parseParamRange(param.range);
        if (!range) {
          // A declared parameter without a usable range cannot be bound-checked; fail loudly
          // instead of silently skipping its min/max compilation.
          malformedRanges.push(`# @param ${param.name} range "${param.range}" (expected "<min>..<max>")`);
          continue;
        }
        const cases = [
          ['default', param.default],
          ['min', range.min],
          ['max', range.max],
        ];
        for (const [edge, val] of cases) {
          const applied = applyParamOverridesWithStats(source, { [param.name]: val });
          if (!applied.replaced.has(param.name)) {
            if (!missingParams.includes(param.name)) missingParams.push(param.name);
            continue;
          }
          const idNum = nextId++;
          boundChecks.push({ idNum, label: `${param.name}=${val} (${edge})` });
          msgs.push({
            jsonrpc: '2.0',
            id: idNum,
            method: 'tools/call',
            params: { name: 'eval', arguments: { code: applied.source, strict: true } },
          });
        }
      }
    }
    if (missingParams.length > 0) {
      const msg = `declared @param not found as top-level assignment: ${missingParams.join(', ')}`;
      failures.push(`${id}: ${msg}`);
      console.error(`FAIL ${id}: ${msg}`);
      continue;
    }
    if (malformedRanges.length > 0) {
      const msg = `unparseable parameter range(s): ${malformedRanges.join('; ')} (pass --skip-param-bounds to bypass)`;
      failures.push(`${id}: ${msg}`);
      console.error(`FAIL ${id}: ${msg}`);
      continue;
    }

    try {
      const { responses } = invokeFormaMcp(msgs, { offline: Boolean(flags.offline) });
      const evalText = assertMcpOk(responses.get(2), `${id} eval`);
      if (!evalText.startsWith('OK')) throw new Error(`${id} eval did not return OK: ${evalText}`);
      assertMcpOk(responses.get(3), `${id} export glb`);
      assertMcpOk(responses.get(4), `${id} export png`);
      for (const check of boundChecks) {
        const txt = assertMcpOk(responses.get(check.idNum), `${id} bound ${check.label}`);
        if (!txt.startsWith('OK')) throw new Error(`${id} bound ${check.label} failed: ${txt}`);
      }
      const glbBytes = fs.readFileSync(glbOut);
      const report = validateGlbContract(glbBytes, meta);
      if (report.errors.length > 0) {
        throw new Error(report.errors.join('; '));
      }
      const warnText = report.warnings.length ? ` WARN=[${report.warnings.join('; ')}]` : '';
      console.log(
        `OK   ${id.padEnd(30)} | ${String(report.inspected.triangleCount).padStart(5)} tris | `
        + `${String(Math.round(report.inspected.totalBytes / 1024)).padStart(3)} KB | `
        + `bounds=${boundChecks.length} | slots=[${report.materials.join(',')}]${warnText}`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      failures.push(`${id}: ${msg}`);
      console.error(`FAIL ${id}: ${msg}`);
    }
  }

  if (failures.length > 0) {
    throw new Error(`Build failed for ${failures.length} asset(s):\n- ${failures.join('\n- ')}`);
  }
}

export function runSync(flags) {
  const propsRoot = getPropsRoot(flags);
  const manifestPath = path.join(propsRoot, 'manifest.json');
  const existingManifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : { version: 1, semanticSlots: [...ALLOWED_SLOTS], assets: [] };
  if (!existingManifest || typeof existingManifest !== 'object' || Array.isArray(existingManifest)) {
    throw new Error('manifest.json must contain a JSON object');
  }
  const existingById = new Map((existingManifest.assets ?? []).map(a => [a.id, a]));

  const filterIds = flags.id
    ? new Set(String(flags.id).split(',').map(s => parseAssetId(s).id))
    : null;
  const extraTags = flags.tags
    ? String(flags.tags).split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    : [];

  const allIds = listBlueprintIds(propsRoot).sort();
  const diskIdSet = new Set(allIds);
  if (filterIds) {
    const missing = [...filterIds].filter(id => !diskIdSet.has(id));
    if (missing.length > 0) {
      throw new Error(`Requested --id blueprint(s) not found on disk: ${missing.join(', ')}`);
    }
  }

  const entries = [];
  for (const id of allIds) {
    const { category, name } = parseAssetId(id);
    const prev = existingById.get(id);
    if (filterIds && !filterIds.has(id)) {
      if (prev) entries.push(prev);
      continue;
    }

    const bpRel = `blueprints/${category}/${name}.forma`;
    const glbRel = `glb/${category}/${name}.glb`;
    const pngRel = `previews/${category}/${name}.png`;
    const bpPath = resolveInside(propsRoot, bpRel);
    const glbPath = resolveInside(propsRoot, glbRel);
    const pngPath = resolveInside(propsRoot, pngRel);
    if (!fs.existsSync(glbPath)) throw new Error(`Missing compiled GLB for ${id}: ${glbRel}`);
    if (!fs.existsSync(pngPath)) throw new Error(`Missing 4-view preview for ${id}: ${pngRel}`);

    const source = fs.readFileSync(bpPath, 'utf8');
    const meta = parseBlueprintMeta(source);
    const glbBytes = fs.readFileSync(glbPath);
    const report = validateGlbContract(glbBytes, meta);
    if (report.errors.length > 0) {
      throw new Error(`Contract check failed for ${id}: ${report.errors.join('; ')}`);
    }

    const mergedTags = [
      ...new Set([
        ...(prev?.tags ?? []),
        ...meta.tags,
        ...(filterIds?.has(id) || !filterIds ? extraTags : []),
        ...((prev?.tags?.length || meta.tags.length || extraTags.length) ? [] : defaultTagsFor(category, name, meta.title || name)),
      ]),
    ];

    entries.push({
      ...(prev ?? {}),
      id,
      category,
      name,
      title: meta.title || prev?.title || name,
      description: meta.description || prev?.description || '',
      blueprint: bpRel,
      glb: glbRel,
      preview: pngRel,
      bytes: report.inspected.totalBytes,
      triangles: report.inspected.triangleCount,
      bounds: report.inspected.bounds,
      nodes: report.nodes,
      movableNodes: meta.movableNodes,
      materialSlots: report.materials,
      params: meta.params,
      tags: mergedTags,
      featured: meta.featured !== null ? meta.featured : Boolean(prev?.featured),
      license: meta.license || prev?.license || 'Apache-2.0',
    });
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));
  const nextManifest = {
    // Preserve top-level manifest metadata (provider, license, and any future keys)
    // for both scoped --id syncs and full catalog syncs.
    ...existingManifest,
    version: existingManifest.version ?? 1,
    semanticSlots: [...ALLOWED_SLOTS],
    count: entries.length,
    totalBytes: entries.reduce((sum, e) => sum + e.bytes, 0),
    totalTriangles: entries.reduce((sum, e) => sum + e.triangles, 0),
    assets: entries,
  };

  const tmpPath = path.join(propsRoot, `.manifest.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(nextManifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmpPath, manifestPath);
  } catch (error) {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw error;
  }
  console.log(
    `Synced manifest.json: ${nextManifest.count} assets, `
    + `${(nextManifest.totalBytes / 1024).toFixed(1)} KB GLB total, ${nextManifest.totalTriangles} triangles`,
  );
  return nextManifest;
}

export function runCheck(flags = {}) {
  const propsRoot = getPropsRoot(flags);
  const maxBytes = parsePositiveIntFlag(flags['max-bytes'], DEFAULT_MAX_BYTES, '--max-bytes');
  const manifestPath = path.join(propsRoot, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const filterIds = flags.id
    ? new Set(String(flags.id).split(',').map(s => parseAssetId(s).id))
    : null;

  const issues = [];
  const warnings = [];
  const assets = Array.isArray(manifest.assets) ? manifest.assets : [];
  const manifestIds = new Set(assets.map(a => a.id));

  if (filterIds) {
    for (const reqId of filterIds) {
      if (!manifestIds.has(reqId)) {
        issues.push(`${reqId}: not found in manifest.json`);
      }
    }
  } else {
    if (manifest.count !== assets.length) {
      issues.push(`manifest.count (${manifest.count}) !== assets.length (${assets.length})`);
    }
    const sumBytes = assets.reduce((s, a) => s + (a.bytes || 0), 0);
    const sumTris = assets.reduce((s, a) => s + (a.triangles || 0), 0);
    if (manifest.totalBytes !== sumBytes) {
      issues.push(`manifest.totalBytes (${manifest.totalBytes}) !== sum (${sumBytes})`);
    }
    if (manifest.totalTriangles !== sumTris) {
      issues.push(`manifest.totalTriangles (${manifest.totalTriangles}) !== sum (${sumTris})`);
    }
    const diskIds = new Set(listBlueprintIds(propsRoot));
    for (const diskId of diskIds) {
      if (!manifestIds.has(diskId)) issues.push(`unregistered blueprint on disk: ${diskId}`);
    }
  }

  let matchedCount = 0;
  for (const entry of assets) {
    if (filterIds && !filterIds.has(entry.id)) continue;
    matchedCount++;
    try {
      const parsed = parseAssetId(entry.id);
      if (parsed.category !== entry.category || parsed.name !== entry.name) {
        issues.push(`${entry.id}: category/name mismatch`);
      }
      const bpPath = resolveInside(propsRoot, entry.blueprint);
      const glbPath = resolveInside(propsRoot, entry.glb);
      const pngPath = resolveInside(propsRoot, entry.preview);
      for (const [label, p] of [['blueprint', bpPath], ['glb', glbPath], ['preview', pngPath]]) {
        if (!fs.existsSync(p)) issues.push(`${entry.id}: missing ${label} file (${p})`);
      }
      if (!fs.existsSync(bpPath) || !fs.existsSync(glbPath) || !fs.existsSync(pngPath)) continue;

      const pngHead = fs.readFileSync(pngPath).subarray(0, 8);
      if (!pngHead.equals(PNG_MAGIC)) issues.push(`${entry.id}: preview is not a valid PNG`);

      const meta = parseBlueprintMeta(fs.readFileSync(bpPath, 'utf8'));
      const glbBytes = fs.readFileSync(glbPath);
      const report = validateGlbContract(glbBytes, meta, { maxBytes });
      for (const err of report.errors) issues.push(`${entry.id}: ${err}`);
      for (const warn of report.warnings) warnings.push(`${entry.id}: ${warn}`);

      if (entry.bytes !== report.inspected.totalBytes) {
        issues.push(`${entry.id}: manifest bytes (${entry.bytes}) !== actual (${report.inspected.totalBytes})`);
      }
      if (entry.triangles !== report.inspected.triangleCount) {
        issues.push(`${entry.id}: manifest triangles (${entry.triangles}) !== actual (${report.inspected.triangleCount})`);
      }
      const expectedSlots = [...report.materials].sort().join(',');
      const manifestSlots = [...(entry.materialSlots ?? [])].sort().join(',');
      if (expectedSlots !== manifestSlots) {
        issues.push(`${entry.id}: manifest materialSlots [${manifestSlots}] !== GLB [${expectedSlots}]`);
      }
      const expectedMovable = [...meta.movableNodes].sort().join(',');
      const manifestMovable = [...(entry.movableNodes ?? [])].sort().join(',');
      if (expectedMovable !== manifestMovable) {
        issues.push(`${entry.id}: manifest movableNodes [${manifestMovable}] !== blueprint [${expectedMovable}]`);
      }
      const manifestParams = normalizeParams(entry.params);
      const blueprintParams = normalizeParams(meta.params);
      if (JSON.stringify(manifestParams) !== JSON.stringify(blueprintParams)) {
        issues.push(
          `${entry.id}: manifest params differ from blueprint `
          + `(manifest ${manifestParams.length} vs blueprint ${blueprintParams.length}: ${describeParamDiff(manifestParams, blueprintParams)})`,
        );
      }
    } catch (error) {
      issues.push(`${entry.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const summary = {
    ok: issues.length === 0,
    checked: matchedCount,
    issues,
    warnings,
  };
  if (flags.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else if (summary.ok) {
    console.log(`PASS: verified ${summary.checked} prop kit(s), 0 issues${warnings.length ? `, ${warnings.length} warning(s)` : ''}.`);
  } else {
    console.error(`FAIL: ${issues.length} issue(s) across ${summary.checked} prop kit(s):\n- ${issues.join('\n- ')}`);
  }
  return summary;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function runSheet(flags) {
  const propsRoot = getPropsRoot(flags);
  const outPath = flags.out ? path.resolve(flags.out) : '';
  if (!outPath) throw new Error('Missing required --out <sheet.png>');
  const cols = parsePositiveIntFlag(flags.cols, 4, '--cols', { min: 1, max: 8 });

  const manifestPath = path.join(propsRoot, 'manifest.json');
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : { assets: [] };
  const byId = new Map((manifest.assets ?? []).map(a => [a.id, a]));
  const items = [];
  if (flags.ids) {
    for (const rawId of String(flags.ids).split(',').map(s => s.trim()).filter(Boolean)) {
      const { category, name, id } = parseAssetId(rawId);
      const fromManifest = byId.get(id);
      if (fromManifest) {
        items.push(fromManifest);
        continue;
      }
      // Support pre-sync visual QA directly from compiled blueprint/GLB/preview files on disk.
      const bpPath = resolveInside(propsRoot, `blueprints/${category}/${name}.forma`);
      const glbPath = resolveInside(propsRoot, `glb/${category}/${name}.glb`);
      const previewRel = `previews/${category}/${name}.png`;
      const pngPath = resolveInside(propsRoot, previewRel);
      if (!fs.existsSync(pngPath)) throw new Error(`Preview not found for ${id}: ${previewRel}`);
      const meta = fs.existsSync(bpPath) ? parseBlueprintMeta(fs.readFileSync(bpPath, 'utf8')) : { title: name };
      const inspected = fs.existsSync(glbPath) ? inspectGlb(fs.readFileSync(glbPath)) : { triangleCount: 0, totalBytes: 0 };
      items.push({
        id,
        category,
        name,
        title: meta.title || name,
        preview: previewRel,
        triangles: inspected.triangleCount,
        bytes: inspected.totalBytes,
      });
    }
  } else {
    items.push(...(manifest.assets ?? []));
  }
  if (items.length === 0) throw new Error('No matching prop kits found for contact sheet');

  const require = createRequire(path.join(DEFAULT_REPO_ROOT, 'package.json'));
  const sharp = require('sharp');

  const cellW = 300;
  const cellH = 348;
  const imgS = 276;
  const pad = 16;
  const headerH = 52;
  const rows = Math.ceil(items.length / cols);
  const width = pad + cols * (cellW + pad);
  const height = headerH + pad + rows * (cellH + pad);

  const composites = [];
  const svgCards = [
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">`,
    `<rect width="${width}" height="${height}" fill="#14161b"/>`,
    `<text x="${pad}" y="34" fill="#eef1f6" font-family="sans-serif" font-size="20" font-weight="700">OpenGame 3D Prop Kits QA Sheet (${items.length} assets)</text>`,
  ];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const r = Math.floor(i / cols);
    const c = i % cols;
    const x = pad + c * (cellW + pad);
    const y = headerH + pad + r * (cellH + pad);
    svgCards.push(`<rect x="${x}" y="${y}" width="${cellW}" height="${cellH}" rx="12" fill="#1f222a"/>`);
    const title = item.title.length > 26 ? `${item.title.slice(0, 25)}…` : item.title;
    const sub = `${item.category} · ${item.triangles} tris · ${Math.round(item.bytes / 1024)} KB`;
    svgCards.push(
      `<text x="${x + 12}" y="${y + imgS + 32}" fill="#f0f4f8" font-family="sans-serif" font-size="14" font-weight="600">${escapeXml(title)}</text>`,
      `<text x="${x + 12}" y="${y + imgS + 52}" fill="#9aa4b4" font-family="sans-serif" font-size="11">${escapeXml(sub)}</text>`,
    );

    const pngPath = resolveInside(propsRoot, item.preview);
    const resized = await sharp(pngPath)
      .resize(imgS, imgS, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .png()
      .toBuffer();
    composites.push({ input: resized, left: x + Math.floor((cellW - imgS) / 2), top: y + 10 });
  }
  svgCards.push('</svg>');

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await sharp(Buffer.from(svgCards.join('')))
    .composite(composites)
    .png({ compressionLevel: 9 })
    .toFile(outPath);

  console.log(`Wrote QA contact sheet (${items.length} items, ${width}x${height}): ${outPath}`);
  return { outPath, count: items.length, width, height };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '-h' || command === '--help') {
    usage();
    return;
  }
  const flags = parseFlags(rest);
  if (command === 'init') {
    runInit(flags);
  } else if (command === 'build') {
    runBuild(flags);
  } else if (command === 'sync') {
    runSync(flags);
  } else if (command === 'check') {
    const res = runCheck(flags);
    if (!res.ok) process.exitCode = 1;
  } else if (command === 'sheet') {
    await runSheet(flags);
  } else {
    throw new Error(`Unknown command "${command}". Run with --help for usage.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
