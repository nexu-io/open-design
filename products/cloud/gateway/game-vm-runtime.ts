import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { QuickJSContext, QuickJSHandle, QuickJSRuntime, QuickJSWASMModule } from 'quickjs-emscripten-core';
import { GameError, getSafeClientHttpErrorStatus } from '../shared/game-error.ts';
// Vendored so packaged builds, which ship without node_modules, can still parse game logic.
import { parse as parseModule } from '../shared/vendor/acorn.mjs';

/** Required named ESM exports for deterministic server-side game logic modules. */
const REQUIRED_LOGIC_EXPORTS = ['meta', 'setup', 'validateAction', 'applyAction', 'isGameOver', 'viewFor'] as const;

const MAX_LOGIC_SOURCE_CHARS = 512 * 1024;
const SANDBOX_MEMORY_LIMIT_BYTES = 8 * 1024 * 1024;
// Keep QuickJS stack cap well below Node's WebAssembly host stack so deep recursion
// is always caught cleanly inside QuickJS without overflowing the WASM call stack.
const SANDBOX_STACK_LIMIT_BYTES = 128 * 1024;
const SANDBOX_INIT_TIMEOUT_MS = 200;
const SANDBOX_CALL_TIMEOUT_MS = 100;

const MAX_META_JSON_CHARS = 64 * 1024;
const MAX_STATE_JSON_CHARS = 2 * 1024 * 1024;
const MAX_VIEW_JSON_CHARS = 1024 * 1024;
const MAX_SUMMARY_JSON_CHARS = 32768;
const MAX_OVER_JSON_CHARS = 16 * 1024;

// Deterministic server-side game logic uses JSON-only state. Disabling Date and TypedArrays
// natively at the QuickJS intrinsic layer removes non-deterministic clocks and large binary
// buffer allocations without brittle JS-level Proxy wrappers.
const SANDBOX_INTRINSICS = {
  BaseObjects: true,
  Date: false,
  Eval: true,
  StringNormalize: true,
  RegExp: true,
  RegExpCompiler: true,
  JSON: true,
  Proxy: true,
  MapSet: true,
  TypedArrays: false,
  Promise: true,
} as const;

const CONTRACT_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  INVALID_FUNCTIONS: 'Invalid logic functions',
  SETUP_SYNC: 'setup must return synchronous state',
  VALIDATE_BOOL: 'validateAction must return boolean',
  APPLY_SYNC: 'applyAction must return synchronous state',
  VIEW_SYNC: 'viewFor must return synchronous JSON',
  VIEW_SIZE: 'viewFor must return JSON under 1 MiB',
  REF_ROUTE_SIZE: 'referenceRoute must return a JSON route under 1 MiB',
  SUMMARY_SIZE: 'Simulation summary must be JSON under 32 KiB; export summarize(state) for large views',
  STATE_SIZE: 'Game state must serialize to JSON under 2 MiB',
  META_SIZE: 'Game meta must serialize to JSON under 64 KiB',
  OVER_SIZE: 'Invalid isGameOver result',
  NO_REF_ROUTE: 'logic.js does not export referenceRoute(playerIndex)',
};

const bundledSandboxUrl = new URL('./quickjs-sandbox.mjs', import.meta.url);
const bundledWasmUrl = new URL('./quickjs-sandbox.wasm', import.meta.url);

async function initQuickJsModule(): Promise<QuickJSWASMModule> {
  if (existsSync(bundledSandboxUrl) && existsSync(bundledWasmUrl)) {
    const mod = await import(bundledSandboxUrl.href);
    const loader = mod.loadQuickJsWasm ?? mod.default?.loadQuickJsWasm;
    if (typeof loader !== 'function') throw new Error('Invalid bundled QuickJS sandbox module');
    return loader(fileURLToPath(bundledWasmUrl));
  }
  const { loadQuickJsWasm } = await import('./quickjs-sandbox-entry.ts');
  return loadQuickJsWasm();
}

let cachedQuickJs: QuickJSWASMModule | null = null;
let quickJsInitFailureCode: string | null = null;
try {
  cachedQuickJs = await initQuickJsModule();
} catch (error) {
  // Packaged server import tests may load server.ts without node_modules or pre-bundled WASM.
  // GameRuntime fails closed if invoked without a loaded WebAssembly sandbox.
  cachedQuickJs = null;
  quickJsInitFailureCode = (error as NodeJS.ErrnoException)?.code ?? (error instanceof Error ? error.name : 'INIT_ERROR');
  if (existsSync(bundledSandboxUrl) || quickJsInitFailureCode !== 'ERR_MODULE_NOT_FOUND') {
    console.warn(`[game-vm-runtime] QuickJS WebAssembly sandbox failed to initialize (${quickJsInitFailureCode})`);
  }
}

type DisposalBox = {
  disposed: boolean;
  handles: QuickJSHandle[];
  context: QuickJSContext;
  runtime: QuickJSRuntime;
};

type ErrorChannelHandles = {
  channel: QuickJSHandle;
  propError: QuickJSHandle;
  propCode: QuickJSHandle;
};

type GameRuntimeOptions = {
  /** Aggregate wall-clock budget (ms) across init + all calls on this runtime instance. */
  totalBudgetMs?: number;
};

function disposeBox(box: DisposalBox): void {
  if (box.disposed) return;
  box.disposed = true;
  // fail-open: best-effort QuickJS teardown cleanup when runtime may already be disposed
  try { box.runtime.removeInterruptHandler(); } catch { /* fail-open: best-effort cleanup */ }
  // Lift memory limit ONLY during final teardown (no guest code can execute) so QuickJS GC can
  // cleanly free cyclic objects after an OOM.
  try { box.runtime.setMemoryLimit(-1); } catch { /* fail-open: best-effort cleanup */ }
  for (const handle of box.handles) {
    if (handle.alive) {
      try { handle.dispose(); } catch { /* fail-open: ignore already-disposed handles */ }
    }
  }
  box.handles.length = 0;
  try { box.context.dispose(); } catch { /* ignore */ }
  try { box.runtime.dispose(); } catch { /* ignore */ }
}

const runtimeFinalizer = new FinalizationRegistry<DisposalBox>(box => {
  disposeBox(box);
});

const MEMORY_USED_PATTERN = /^memory used\s+\d+\s+(\d+)/m;

function readRuntimeMemoryUsed(runtime: QuickJSRuntime): number {
  try {
    const dump = runtime.dumpMemoryUsage();
    const match = MEMORY_USED_PATTERN.exec(dump);
    return match ? Number(match[1]) : 0;
  } catch {
    // fail-open: memory probe may fail if runtime is already torn down; callers still fail closed on error
    return 0;
  }
}

function parseSandboxJson<T>(raw: string, fallbackMessage: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new GameError(fallbackMessage, 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
  }
}

function inspectLogicAst(root: unknown): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    const record = node as Record<string, any>;
    const member = record.type === 'MemberExpression' && record.object?.type === 'Identifier';
    const property = record.computed ? record.property?.value : record.property?.name;
    if (
      record.type === 'ImportDeclaration'
      || record.type === 'ImportExpression'
      || (record.type === 'Identifier' && record.name === 'require')
      || (member && ((record.object.name === 'Math' && property === 'random') || (record.object.name === 'Date' && property === 'now')))
    ) {
      throw new GameError('logic.js cannot import/require, Math.random or Date.now (use ctx.random() and ctx.now instead)', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    for (const value of Object.values(record)) {
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) {
          if (value[i] && typeof value[i] === 'object') stack.push(value[i]);
        }
      } else if (value && typeof value === 'object') {
        stack.push(value);
      }
    }
  }
}

/**
 * Maps an unexpected error in `gameHttp` without leaking raw internal messages or filesystem paths.
 * Only explicitly tagged 4xx client validation errors (`markSafeClientHttpError`), `ENOENT`,
 * `SyntaxError`, and `URIError` map to client 4xx responses; untagged downstream errors that
 * happen to carry a numeric `.status` are redacted to a generic 500.
 */
export function classifyUnexpectedGameHttpError(error: unknown): { status: number; message: string } {
  if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
    return { status: 404, message: 'Game resource not found' };
  }
  if (error instanceof SyntaxError) {
    return { status: 400, message: 'Invalid JSON request body' };
  }
  if (error instanceof URIError) {
    return { status: 400, message: 'Invalid URL encoding' };
  }
  const safeStatus = getSafeClientHttpErrorStatus(error);
  if (safeStatus !== undefined && error instanceof Error) {
    return { status: safeStatus, message: error.message };
  }
  return { status: 500, message: 'Internal game service error' };
}

/**
 * Classifies a QuickJS exception handle without EVER calling `context.dump()`, reading guest
 * properties, invoking guest getters/proxies, or lifting the runtime memory limit.
 * Internal sandbox errors are identified strictly by O(1) C-level handle identity (`sameValue`)
 * against the host-private `Object.create(null)` error channel owned by `sandbox-bootstrap.js`.
 */
function classifySandboxError(
  runtime: QuickJSRuntime,
  context: QuickJSContext,
  errorHandle: QuickJSHandle,
  errorChannel: ErrorChannelHandles | null,
  timedOut: boolean,
  memoryExceeded: boolean,
): GameError {
  try {
    if (timedOut) {
      return new GameError('Game logic execution timed out', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    if (memoryExceeded) {
      return new GameError('Game logic exceeded memory limit', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    if (errorChannel) {
      let lastErrorHandle: QuickJSHandle | null = null;
      let codeHandle: QuickJSHandle | null = null;
      try {
        lastErrorHandle = context.getProp(errorChannel.channel, errorChannel.propError);
        const isInternalError = context.sameValue(errorHandle, lastErrorHandle);
        if (isInternalError) {
          codeHandle = context.getProp(errorChannel.channel, errorChannel.propCode);
          const code = context.typeof(codeHandle) === 'string' ? context.getString(codeHandle) : '';
          if (code && Object.hasOwn(CONTRACT_ERROR_MESSAGES, code)) {
            return new GameError(CONTRACT_ERROR_MESSAGES[code], 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
          }
          if (code === 'CODE_GEN_DISALLOWED') {
            return new GameError('Code generation from strings disallowed for this context', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
          }
          if (code === 'MEMORY_LIMIT') {
            return new GameError('Game logic exceeded memory limit', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
          }
        }
      } catch {
        // fail-open: if the runtime is out of memory while reading the channel, fall through to generic sanitized error below
      } finally {
        if (codeHandle?.alive) codeHandle.dispose();
        if (lastErrorHandle?.alive) lastErrorHandle.dispose();
        // fail-open: clear channel reference so caught errors are never retained
        try { context.setProp(errorChannel.channel, errorChannel.propError, context.null); } catch { /* fail-open: best-effort cleanup */ }
      }
    }
    if (readRuntimeMemoryUsed(runtime) > SANDBOX_MEMORY_LIMIT_BYTES) {
      return new GameError('Game logic exceeded memory limit', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    return new GameError('logic.js runtime error', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
  } finally {
    if (errorHandle.alive) errorHandle.dispose();
  }
}

type SandboxApiHandles = {
  api: QuickJSHandle;
  metaJson: QuickJSHandle;
  setup: QuickJSHandle;
  tick: QuickJSHandle;
  membership: QuickJSHandle;
  apply: QuickJSHandle;
  view: QuickJSHandle;
  referenceRoute: QuickJSHandle;
  summary: QuickJSHandle;
  over: QuickJSHandle;
};

function buildSandboxBootstrapScript(seedHash: number): string {
  return `"use strict";
(() => {
  const __stringify = JSON.stringify;
  const __parse = JSON.parse;
  const __EvalError = EvalError;
  const __Error = Error;
  const __ObjectCreate = Object.create;
  const __ObjectDefineProperty = Object.defineProperty;
  const __ObjectGetPrototypeOf = Object.getPrototypeOf;
  const __errorChannel = __ObjectCreate(null);
  __errorChannel.code = '';
  __errorChannel.error = null;
  const __contract = (code) => {
    const err = new __Error();
    __errorChannel.code = code;
    __errorChannel.error = err;
    throw err;
  };
  const __disallowCodeGen = () => {
    const err = new __EvalError('Code generation from strings disallowed for this context');
    __errorChannel.code = 'CODE_GEN_DISALLOWED';
    __errorChannel.error = err;
    throw err;
  };
  const __FunctionProto = Function.prototype;
  const __extraFnProtos = [async function(){}, function*(){}, async function*(){}].map(fn => __ObjectGetPrototypeOf(fn));
  __ObjectDefineProperty(globalThis, 'eval', { value: __disallowCodeGen, writable: false, configurable: false });
  __ObjectDefineProperty(globalThis, 'Function', { value: __disallowCodeGen, writable: false, configurable: false });
  __ObjectDefineProperty(__FunctionProto, 'constructor', { value: __disallowCodeGen, writable: false, configurable: false });
  for (const proto of __extraFnProtos) {
    if (proto) __ObjectDefineProperty(proto, 'constructor', { value: __disallowCodeGen, writable: false, configurable: false });
  }
  Math.random = undefined;
  let __seed = ${seedHash};
  const __ctx = {
    tick: 0,
    now: 0,
    random() {
      __seed = (Math.imul(__seed, 1664525) + 1013904223) >>> 0;
      return __seed / 4294967296;
    },
  };
  let __state;
  const __stringifyBounded = (value, maxChars, sizeCode) => {
    const out = __stringify(value);
    if (typeof out === 'string' && out.length > maxChars) __contract(sizeCode);
    return out;
  };
  const bindExports = (__exports) => {
    if (!__exports || [__exports.setup, __exports.validateAction, __exports.applyAction, __exports.isGameOver, __exports.viewFor].some(f => typeof f !== 'function')) {
      __contract('INVALID_FUNCTIONS');
    }
    return {
      metaJson() { return __stringifyBounded(__exports.meta, ${MAX_META_JSON_CHARS}, 'META_SIZE'); },
      setup(playersJson) {
        __state = __exports.setup(__ctx, __parse(playersJson));
        if (__state === undefined || __state?.then) __contract('SETUP_SYNC');
        __stringifyBounded(__state, ${MAX_STATE_JSON_CHARS}, 'STATE_SIZE');
      },
      tick(tick, tickRate) {
        __ctx.tick = tick;
        __ctx.now = tick * 1000 / tickRate;
        if (__exports.meta && __exports.meta.serverTick === true) {
          __state = __exports.applyAction(__state, null, { type: 'tick' }, __ctx);
        }
      },
      membership(payloadJson) {
        if (__exports.meta && __exports.meta.serverTick === true) {
          __state = __exports.applyAction(__state, null, __parse(payloadJson), __ctx);
        }
      },
      apply(playerJson, actionJson, dryRun) {
        const player = __parse(playerJson);
        const action = __parse(actionJson);
        const valid = __exports.validateAction(__state, player, action, __ctx);
        if (typeof valid !== 'boolean') __contract('VALIDATE_BOOL');
        if (valid || dryRun) {
          __state = __exports.applyAction(__state, player, action, __ctx);
          if (__state === undefined || __state?.then) __contract('APPLY_SYNC');
          __stringifyBounded(__state, ${MAX_STATE_JSON_CHARS}, 'STATE_SIZE');
        }
      },
      view(playerJson) {
        const view = __exports.viewFor(__state, __parse(playerJson), __ctx);
        if (view?.then) __contract('VIEW_SYNC');
        return __stringifyBounded(view, ${MAX_VIEW_JSON_CHARS}, 'VIEW_SIZE');
      },
      referenceRoute(index) {
        if (typeof __exports.referenceRoute !== 'function') __contract('NO_REF_ROUTE');
        return __stringifyBounded(__exports.referenceRoute(index), ${MAX_VIEW_JSON_CHARS}, 'REF_ROUTE_SIZE');
      },
      summary(playerJson) {
        const out = typeof __exports.summarize === 'function'
          ? __exports.summarize(__parse(__stringifyBounded(__state, ${MAX_STATE_JSON_CHARS}, 'STATE_SIZE')))
          : __exports.viewFor(__state, __parse(playerJson), __ctx);
        return __stringifyBounded(out, ${MAX_SUMMARY_JSON_CHARS}, 'SUMMARY_SIZE');
      },
      over() { return __stringifyBounded(__exports.isGameOver(__state, __ctx), ${MAX_OVER_JSON_CHARS}, 'OVER_SIZE'); },
    };
  };
  return { errorChannel: __errorChannel, bindExports };
})();`;
}

/**
 * Deterministic game logic sandbox backed by an isolated QuickJS WebAssembly runtime.
 * Runs in separate WASM linear memory with strict memory, stack, and CPU timeout caps,
 * zero host Node/V8 bindings, and no module loader.
 */
export class GameRuntime {
  private readonly box: DisposalBox;
  private readonly errorChannel: ErrorChannelHandles;
  private readonly api: SandboxApiHandles;
  private readonly optionalExports: Set<string>;
  private readonly operationDeadline: number | undefined;
  meta: { minPlayers: number; maxPlayers: number; tickRate: number; simulationScope?: string };

  constructor(source: string, seed: string, options?: GameRuntimeOptions) {
    if (!cachedQuickJs) {
      throw new GameError('Game logic sandbox runtime is unavailable', 503, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    if (typeof source !== 'string' || source.length > MAX_LOGIC_SOURCE_CHARS) {
      throw new GameError('logic.js exceeds maximum allowed size', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    this.operationDeadline = typeof options?.totalBudgetMs === 'number' && options.totalBudgetMs > 0
      ? Date.now() + options.totalBudgetMs
      : undefined;

    let ast: any;
    try {
      ast = parseModule(source, { ecmaVersion: 'latest', sourceType: 'module' });
    } catch {
      throw new GameError('Invalid logic.js syntax', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    inspectLogicAst(ast);
    const replacements: { start: number; end: number; text: string }[] = [];
    const exports: string[] = [];
    for (const node of ast.body as any[]) {
      if (node.type === 'ExportNamedDeclaration') {
        if (node.source) throw new GameError('Re-exports are unavailable in logic.js; define named exports directly', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
        if (node.declaration) {
          const decl = node.declaration;
          exports.push(...(decl.id ? [decl.id.name] : decl.declarations.map((d: any) => d.id.name)));
          replacements.push({ start: node.start, end: decl.start, text: '' });
        } else {
          exports.push(...node.specifiers.map((s: any) => s.exported.name));
          replacements.push({
            start: node.start,
            end: node.end,
            text: node.specifiers
              .map((s: any) => `const ${s.exported.name} = ${s.local.name};`)
              .filter((_: string, i: number) => node.specifiers[i].exported.name !== node.specifiers[i].local.name)
              .join('\n'),
          });
        }
      } else if (node.type === 'ExportAllDeclaration') {
        throw new GameError('Re-exports are unavailable in logic.js; define named exports directly', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
      } else if (node.type === 'ExportDefaultDeclaration') {
        throw new GameError(`logic.js cannot use export default; remove it and use named exports only (required: ${REQUIRED_LOGIC_EXPORTS.join(', ')})`, 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
      } else if (node.type === 'ImportDeclaration') {
        throw new GameError('logic.js cannot import/require, Math.random or Date.now (use ctx.random() and ctx.now instead)', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
      }
    }
    this.optionalExports = new Set(exports);
    const missingExports = REQUIRED_LOGIC_EXPORTS.filter(name => !exports.includes(name));
    if (missingExports.length > 0) {
      throw new GameError(
        `Missing logic export${missingExports.length > 1 ? 's' : ''}: ${missingExports.join(', ')} (required named exports: ${REQUIRED_LOGIC_EXPORTS.join(', ')})`,
        400,
        'GAME_LOGIC_RUNTIME_ERROR',
        false,
      );
    }
    for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
      source = source.slice(0, replacement.start) + replacement.text + source.slice(replacement.end);
    }

    const runtime = cachedQuickJs.newRuntime();
    let context: QuickJSContext;
    try {
      runtime.setMemoryLimit(SANDBOX_MEMORY_LIMIT_BYTES);
      runtime.setMaxStackSize(SANDBOX_STACK_LIMIT_BYTES);
      context = runtime.newContext({ intrinsics: SANDBOX_INTRINSICS });
    } catch (error) {
      try { runtime.dispose(); } catch { /* fail-open: best-effort cleanup */ }
      throw error;
    }
    const box: DisposalBox = { disposed: false, handles: [], context, runtime };
    this.box = box;

    const hash = createHash('sha256').update(seed).digest().readUInt32LE();
    const hasReferenceRoute = this.optionalExports.has('referenceRoute');
    const hasSummarize = this.optionalExports.has('summarize');
    const bootstrapScript = buildSandboxBootstrapScript(hash);
    const guestScript = `"use strict";
(() => {
${source}
  return {
    meta,
    setup,
    validateAction,
    applyAction,
    isGameOver,
    viewFor,
    referenceRoute: ${hasReferenceRoute ? '(typeof referenceRoute === "function" ? referenceRoute : undefined)' : 'undefined'},
    summarize: ${hasSummarize ? '(typeof summarize === "function" ? summarize : undefined)' : 'undefined'},
  };
})();`;

    let bootstrapHandle: QuickJSHandle | null = null;
    let bindExportsHandle: QuickJSHandle | null = null;
    let exportsHandle: QuickJSHandle | null = null;
    try {
      // Phase 1: Initialize hardened intrinsics, host-private error channel, and export binder
      // in an isolated eval scope unreachable from guest `source`.
      bootstrapHandle = this.withGuards(SANDBOX_INIT_TIMEOUT_MS, (guards) => {
        const res = context.evalCode(bootstrapScript, 'sandbox-bootstrap.js');
        if ('error' in res && res.error) {
          throw classifySandboxError(runtime, context, res.error, null, guards.timedOut(), guards.memoryExceeded());
        }
        return (res as { value: QuickJSHandle }).value;
      });
      box.handles.push(bootstrapHandle);
      const channelHandle = context.getProp(bootstrapHandle, 'errorChannel');
      const propErrorHandle = context.newString('error');
      const propCodeHandle = context.newString('code');
      box.handles.push(channelHandle, propErrorHandle, propCodeHandle);
      this.errorChannel = {
        channel: channelHandle,
        propError: propErrorHandle,
        propCode: propCodeHandle,
      };
      bindExportsHandle = context.getProp(bootstrapHandle, 'bindExports');
      box.handles.push(bindExportsHandle);
      bootstrapHandle.dispose();
      bootstrapHandle = null;

      // Phase 2: Evaluate untrusted guest `source` in its own top-level IIFE with zero lexical
      // access to bootstrap closure variables (`__errorChannel`, `__ctx`, `__state`, `__seed`).
      exportsHandle = this.withGuards(SANDBOX_INIT_TIMEOUT_MS, (guards) => {
        const res = context.evalCode(guestScript, 'logic.js');
        if ('error' in res && res.error) {
          throw classifySandboxError(runtime, context, res.error, this.errorChannel, guards.timedOut(), guards.memoryExceeded());
        }
        return (res as { value: QuickJSHandle }).value;
      });
      box.handles.push(exportsHandle);

      // Phase 3: Bind validated guest exports into the private API closure.
      const apiHandle = this.withGuards(SANDBOX_INIT_TIMEOUT_MS, (guards) => {
        const res = context.callFunction(bindExportsHandle!, context.undefined, exportsHandle!);
        if ('error' in res && res.error) {
          throw classifySandboxError(runtime, context, res.error, this.errorChannel, guards.timedOut(), guards.memoryExceeded());
        }
        return (res as { value: QuickJSHandle }).value;
      });
      exportsHandle.dispose();
      exportsHandle = null;
      bindExportsHandle.dispose();
      bindExportsHandle = null;

      const getMethod = (name: string): QuickJSHandle => {
        const handle = context.getProp(apiHandle, name);
        box.handles.push(handle);
        return handle;
      };
      box.handles.push(apiHandle);
      this.api = {
        api: apiHandle,
        metaJson: getMethod('metaJson'),
        setup: getMethod('setup'),
        tick: getMethod('tick'),
        membership: getMethod('membership'),
        apply: getMethod('apply'),
        view: getMethod('view'),
        referenceRoute: getMethod('referenceRoute'),
        summary: getMethod('summary'),
        over: getMethod('over'),
      };
      const rawMeta = this.callString(this.api.metaJson);
      if (typeof rawMeta !== 'string') {
        throw new GameError('Invalid player limits', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
      }
      this.meta = parseSandboxJson(rawMeta, 'Invalid player limits');
      if (
        !this.meta
        || !Number.isInteger(this.meta.minPlayers)
        || !Number.isInteger(this.meta.maxPlayers)
        || this.meta.minPlayers < 1
        || this.meta.maxPlayers < this.meta.minPlayers
        || this.meta.maxPlayers > 32
      ) {
        throw new GameError('Invalid player limits', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
      }
      this.meta.tickRate ??= 20;
      if (!Number.isFinite(this.meta.tickRate) || this.meta.tickRate < 1 || this.meta.tickRate > 60) {
        throw new GameError('tickRate must be 1–60 Hz', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
      }
      runtimeFinalizer.register(this, box, this);
    } catch (error) {
      if (exportsHandle?.alive) exportsHandle.dispose();
      if (bindExportsHandle?.alive) bindExportsHandle.dispose();
      if (bootstrapHandle?.alive) bootstrapHandle.dispose();
      disposeBox(box);
      throw error;
    }
  }

  dispose(): void {
    runtimeFinalizer.unregister(this);
    disposeBox(this.box);
  }

  private withGuards<T>(
    timeoutMs: number,
    fn: (guards: { timedOut: () => boolean; memoryExceeded: () => boolean }) => T,
  ): T {
    if (this.box.disposed) {
      throw new GameError('Game logic runtime has been disposed', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    const now = Date.now();
    const callDeadline = now + timeoutMs;
    const deadline = this.operationDeadline !== undefined
      ? Math.min(callDeadline, this.operationDeadline)
      : callDeadline;
    if (now >= deadline) {
      throw new GameError('Game logic execution timed out', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    let timedOut = false;
    let memoryExceeded = false;
    this.box.runtime.setInterruptHandler(() => {
      if (Date.now() >= deadline) {
        timedOut = true;
        return true;
      }
      if (readRuntimeMemoryUsed(this.box.runtime) > SANDBOX_MEMORY_LIMIT_BYTES) {
        memoryExceeded = true;
        return true;
      }
      return false;
    });
    try {
      const value = fn({
        timedOut: () => timedOut,
        memoryExceeded: () => memoryExceeded,
      });
      if (!this.box.disposed && readRuntimeMemoryUsed(this.box.runtime) > SANDBOX_MEMORY_LIMIT_BYTES) {
        if (value && typeof (value as { dispose?: unknown }).dispose === 'function') {
          try { (value as { dispose: () => void }).dispose(); } catch { /* fail-open: best-effort cleanup */ }
        }
        disposeBox(this.box);
        throw new GameError('Game logic exceeded memory limit', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
      }
      return value;
    } catch (error) {
      if (memoryExceeded || (!this.box.disposed && readRuntimeMemoryUsed(this.box.runtime) > SANDBOX_MEMORY_LIMIT_BYTES)) {
        disposeBox(this.box);
      }
      throw error;
    } finally {
      if (!this.box.disposed) this.box.runtime.removeInterruptHandler();
    }
  }

  private call(fnHandle: QuickJSHandle, args: Array<string | number | boolean> = []): QuickJSHandle {
    if (this.box.disposed) {
      throw new GameError('Game logic runtime has been disposed', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    const context = this.box.context;
    return this.withGuards(SANDBOX_CALL_TIMEOUT_MS, (guards) => {
      const argHandles: QuickJSHandle[] = [];
      try {
        for (const arg of args) {
          if (typeof arg === 'string') argHandles.push(context.newString(arg));
          else if (typeof arg === 'number') argHandles.push(context.newNumber(arg));
          else argHandles.push(arg ? context.true : context.false);
        }
        const res = context.callFunction(fnHandle, this.api.api, ...argHandles);
        if ('error' in res && res.error) {
          throw classifySandboxError(
            this.box.runtime,
            context,
            res.error,
            this.errorChannel,
            guards.timedOut(),
            guards.memoryExceeded(),
          );
        }
        return (res as { value: QuickJSHandle }).value;
      } finally {
        for (const handle of argHandles) {
          if (handle.alive) handle.dispose();
        }
      }
    });
  }

  private callVoid(fnHandle: QuickJSHandle, args: Array<string | number | boolean> = []): void {
    const result = this.call(fnHandle, args);
    if (!this.box.disposed && result.alive) result.dispose();
  }

  private callString(fnHandle: QuickJSHandle, args: Array<string | number | boolean> = []): string | undefined {
    const result = this.call(fnHandle, args);
    try {
      if (this.box.disposed || !result.alive || this.box.context.typeof(result) !== 'string') return undefined;
      return this.box.context.getString(result);
    } finally {
      if (!this.box.disposed && result.alive) result.dispose();
    }
  }

  setup(players: string[]) {
    this.callVoid(this.api.setup, [JSON.stringify(players)]);
  }

  tick(tick: number) {
    this.callVoid(this.api.tick, [tick, this.meta.tickRate]);
  }

  membership(player: string, connected: boolean, expired = false) {
    this.callVoid(this.api.membership, [JSON.stringify({ type: 'membership', player, connected, expired })]);
  }

  apply(player: string, action: unknown, dryRun = false) {
    this.callVoid(this.api.apply, [JSON.stringify(player), JSON.stringify(action ?? null), dryRun]);
  }

  view(player: string) {
    const result = this.callString(this.api.view, [JSON.stringify(player)]);
    if (typeof result !== 'string' || result.length > MAX_VIEW_JSON_CHARS) {
      throw new GameError('viewFor must return JSON under 1 MiB', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    return parseSandboxJson(result, 'viewFor must return synchronous JSON');
  }

  referenceRoute(index: number) {
    if (!this.optionalExports.has('referenceRoute')) {
      throw new GameError('logic.js does not export referenceRoute(playerIndex)', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    const result = this.callString(this.api.referenceRoute, [index]);
    if (typeof result !== 'string' || result.length > MAX_VIEW_JSON_CHARS) {
      throw new GameError('referenceRoute must return a JSON route under 1 MiB', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    return parseSandboxJson(result, 'referenceRoute must return a JSON route under 1 MiB');
  }

  summary(player: string) {
    const json = this.callString(this.api.summary, [JSON.stringify(player)]);
    if (typeof json !== 'string' || json.length > MAX_SUMMARY_JSON_CHARS) {
      throw new GameError('Simulation summary must be JSON under 32 KiB; export summarize(state) for large views', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    return parseSandboxJson(json, 'Simulation summary must be JSON under 32 KiB; export summarize(state) for large views');
  }

  over(): { over: boolean; winners?: string[] } {
    const raw = this.callString(this.api.over);
    const result = typeof raw === 'string'
      ? parseSandboxJson<{ over?: unknown; winners?: unknown }>(raw, 'Invalid isGameOver result')
      : undefined;
    if (
      typeof result?.over !== 'boolean'
      || (result.winners !== undefined && (!Array.isArray(result.winners) || result.winners.some((id: unknown) => typeof id !== 'string')))
    ) {
      throw new GameError('Invalid isGameOver result', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    return result as { over: boolean; winners?: string[] };
  }
}
