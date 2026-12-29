/** Isolates miniprogram-ci and its subprocess manager from the local daemon. */
import { setDefaultResultOrder } from 'node:dns';
import { writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setDefaultAutoSelectFamily } from 'node:net';
import { pathToFileURL } from 'node:url';

export type WechatCiJob = {
  kind: 'preview' | 'upload';
  appid: string;
  projectPath: string;
  privateKeyPath: string;
  version?: string;
  desc?: string;
  qrcodeOutputDest?: string;
};
export type WechatCiResult = { ok: true; data: unknown } | { ok: false; message: string; errCode?: string | number };

export type WechatCiMethod = 'preview' | 'upload';
export type WechatCiSdk = {
  Project: new (options: { appid: string; type: 'miniGame'; projectPath: string; privateKeyPath: string; ignores: string[] }) => unknown;
  preview: (options: any) => Promise<unknown>;
  upload: (options: any) => Promise<any>;
};

const MODULE_MISSING_CODES = new Set(['WECHAT_CI_MISSING', 'MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND']);
const CJS_FALLBACK_CODES = new Set(['ERR_REQUIRE_ESM', 'ERR_REQUIRE_ASYNC_MODULE', 'ERR_UNKNOWN_FILE_EXTENSION', 'MODULE_NOT_FOUND']);

function hasRequiredCiExports(candidate: unknown, requiredMethods: readonly WechatCiMethod[]): candidate is WechatCiSdk {
  if (!candidate || (typeof candidate !== 'object' && typeof candidate !== 'function')) return false;
  const record = candidate as Record<string, unknown>;
  return typeof record.Project === 'function' && requiredMethods.every(method => typeof record[method] === 'function');
}

/**
 * Normalize CommonJS and ESM module namespaces for miniprogram-ci.
 * Node 22 / Electron 35 expose minified CJS exports only under `.default`, whereas
 * Node 24+ cjs-module-lexer lifts named exports onto the top-level namespace.
 */
export function resolveWechatCiModule(
  mod: unknown,
  requiredMethods: readonly WechatCiMethod[] = ['preview', 'upload'],
): WechatCiSdk {
  const top = mod as Record<string, unknown> | null | undefined;
  const firstDefault = top && typeof top === 'object' ? (top.default as Record<string, unknown> | undefined) : undefined;
  const nestedDefault = firstDefault && typeof firstDefault === 'object' ? firstDefault.default : undefined;
  for (const candidate of [top, firstDefault, nestedDefault]) {
    if (hasRequiredCiExports(candidate, requiredMethods)) return candidate;
  }
  const missing = [
    ...(typeof top?.Project !== 'function' && typeof firstDefault?.Project !== 'function' ? ['Project'] : []),
    ...requiredMethods.filter(method => typeof top?.[method] !== 'function' && typeof firstDefault?.[method] !== 'function'),
  ];
  throw Object.assign(
    new Error(`miniprogram-ci module is missing required export(s): ${missing.join(', ') || 'Project'}`),
    { code: 'WECHAT_CI_INVALID_MODULE' },
  );
}

/**
 * Load raw miniprogram-ci via createRequire relative to this worker file so resolution
 * is independent of Node's ESM CJS lexer version and independent of process.cwd().
 */
export async function loadDefaultWechatCiRaw(): Promise<unknown> {
  const localRequire = createRequire(import.meta.url);
  try {
    return localRequire('miniprogram-ci');
  } catch (error) {
    const code = String((error as { code?: unknown } | null)?.code ?? '');
    if (!CJS_FALLBACK_CODES.has(code)) throw error;
    try {
      return await import('miniprogram-ci');
    } catch (importError) {
      const importCode = String((importError as { code?: unknown } | null)?.code ?? '');
      if (MODULE_MISSING_CODES.has(importCode) || code === 'MODULE_NOT_FOUND') {
        throw Object.assign(new Error('miniprogram-ci could not be loaded'), { code: 'WECHAT_CI_MISSING' });
      }
      throw importError;
    }
  }
}

/** Load and validate the full default miniprogram-ci SDK exports. */
export async function loadDefaultWechatCi(): Promise<WechatCiSdk> {
  return resolveWechatCiModule(await loadDefaultWechatCiRaw(), ['preview', 'upload']);
}

/** The loader seam lets subprocess tests exercise the real fatal-error handlers without the SDK or network. */
export async function runWechatCiWorker(loadCi: () => Promise<any> = loadDefaultWechatCiRaw) {
  // WeChat checks the caller against the IP allowlist. macOS rotates temporary IPv6 addresses, so an
  // allowlisted IPv6 goes stale; send WeChat requests over the stable IPv4 address instead.
  setDefaultResultOrder('ipv4first');
  setDefaultAutoSelectFamily(false);
  let reported = false;
  const report = (result: WechatCiResult) => {
    if (reported) return;
    reported = true;
    // fd 3 is the only result channel; SDK stdout and stderr remain ordinary chatter.
    try { writeSync(3, JSON.stringify(result) + '\n'); }
    finally { process.exit(result.ok ? 0 : 1); }
  };
  const fail = (error: unknown) => {
    const value = error as { message?: unknown; code?: unknown; errCode?: unknown; errMsg?: unknown } | null;
    let message = String(value?.message ?? error).replace(/^(?:(?:Error|CodeError):\s*)+/, '');
    if (value?.errMsg !== undefined) {
      const detail = `${String(value.errCode ?? value.code ?? '')}: ${String(value.errMsg)}`;
      if (!message.includes(detail)) message += `; ${detail}`;
    }
    const code = value?.code ?? value?.errCode;
    report({ ok: false, message, ...(code !== undefined ? { errCode: String(code) } : {}) });
  };
  process.on('unhandledRejection', fail);
  process.on('uncaughtException', fail);
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    const job = JSON.parse(Buffer.concat(chunks).toString('utf8')) as WechatCiJob;
    let rawCi: unknown;
    try {
      rawCi = await loadCi();
    } catch (error) {
      const code = String((error as { code?: unknown } | null)?.code ?? '');
      if (loadCi !== loadDefaultWechatCiRaw || MODULE_MISSING_CODES.has(code)) {
        report({ ok: false, message: 'miniprogram-ci could not be loaded', errCode: 'WECHAT_CI_MISSING' });
        return;
      }
      fail(error);
      return;
    }
    // Validate and unwrap outside the WECHAT_CI_MISSING catch so shape/interop failures keep exact diagnostics.
    const ci = resolveWechatCiModule(rawCi, [job.kind]);
    const project = new ci.Project({ appid: job.appid, type: 'miniGame', projectPath: job.projectPath,
      privateKeyPath: job.privateKeyPath, ignores: ['node_modules/**/*', 'mock-*.js', 'port-report.json'] });
    const common = { project, setting: { es6: true, minify: true }, robot: 1, onProgressUpdate: () => {} };
    const result = job.kind === 'preview'
      ? await ci.preview({ ...common, desc: job.desc || 'OpenDesign preview', qrcodeFormat: 'image', qrcodeOutputDest: job.qrcodeOutputDest })
      : await ci.upload({ ...common, version: job.version, desc: job.desc });
    report({ ok: true, data: job.kind === 'preview' ? null : { ...(result?.subPackageInfo !== undefined ? { subPackageInfo: result.subPackageInfo } : {}) } });
  } catch (error) { fail(error); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) void runWechatCiWorker();
