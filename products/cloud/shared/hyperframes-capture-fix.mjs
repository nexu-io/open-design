import { registerHooks } from 'node:module';
import { runtimeEnv } from './runtime-env.ts';

const chromeLauncher = /\/node_modules\/puppeteer-core\/lib\/puppeteer\/node\/ChromeLauncher\.js$/;
const loopbackProxyUrlRe = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/;
const allowedLoopbackHostRe = /^(?:127\.0\.0\.1|localhost):(\d{1,5})$/;
const egressDisabledFeatures = ['AsyncDns', 'DnsOverHttps'];

function ensureAllowedLoopbackRegistry() {
  if (!(globalThis.__hfRenderAllowedLoopbackHosts instanceof Map)) {
    globalThis.__hfRenderAllowedLoopbackHosts = new Map();
  }
  return globalThis.__hfRenderAllowedLoopbackHosts;
}

function normalizeLoopbackPort(rawPortOrUrl) {
  if (typeof rawPortOrUrl === 'number') {
    return Number.isInteger(rawPortOrUrl) && rawPortOrUrl >= 1 && rawPortOrUrl <= 65_535
      ? rawPortOrUrl
      : null;
  }
  if (typeof rawPortOrUrl !== 'string') return null;
  const trimmed = rawPortOrUrl.trim();
  if (!trimmed) return null;
  const direct = allowedLoopbackHostRe.exec(trimmed);
  if (direct) {
    const port = Number.parseInt(direct[1], 10);
    return port >= 1 && port <= 65_535 ? port : null;
  }
  if (!URL.canParse(trimmed)) return null;
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:') return null;
  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') return null;
  const port = Number.parseInt(parsed.port, 10);
  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : null;
}

export function registerRenderAllowedLoopbackHost(rawPortOrUrl) {
  const port = normalizeLoopbackPort(rawPortOrUrl);
  if (port === null) return () => {};
  const registry = ensureAllowedLoopbackRegistry();
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  for (const host of hosts) {
    registry.set(host, (registry.get(host) ?? 0) + 1);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const host of hosts) {
      const next = (registry.get(host) ?? 0) - 1;
      if (next <= 0) registry.delete(host);
      else registry.set(host, next);
    }
  };
}

function collectAllowedLoopbackHosts(allowedLoopbackHosts) {
  const out = new Set();
  if (!allowedLoopbackHosts) return [];
  const entries = allowedLoopbackHosts instanceof Map
    ? allowedLoopbackHosts.keys()
    : allowedLoopbackHosts;
  for (const entry of entries) {
    if (typeof entry !== 'string') continue;
    const trimmed = entry.trim().toLowerCase();
    const match = allowedLoopbackHostRe.exec(trimmed);
    if (!match) continue;
    const port = Number.parseInt(match[1], 10);
    if (port >= 1 && port <= 65_535) out.add(trimmed);
  }
  return [...out].sort();
}

export function applyRenderEgressProxyArgs(chromeArguments, rawProxyUrl, allowedLoopbackHosts) {
  if (!Array.isArray(chromeArguments)) {
    throw new Error('RENDER_EGRESS_PROXY_INVALID_ARGS');
  }
  const trimmedProxy = typeof rawProxyUrl === 'string' ? rawProxyUrl.trim() : '';
  const proxyMatch = loopbackProxyUrlRe.exec(trimmedProxy);
  if (!proxyMatch) {
    throw new Error(`RENDER_EGRESS_PROXY_INVALID_URL: "${String(rawProxyUrl)}"`);
  }
  const proxyPort = Number.parseInt(proxyMatch[1], 10);
  if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65_535) {
    throw new Error(`RENDER_EGRESS_PROXY_INVALID_PORT: "${String(rawProxyUrl)}"`);
  }

  const disabledFeatures = [];
  const strippedPrefixes = [
    '--proxy-server=',
    '--proxy-bypass-list=',
    '--proxy-pac-url=',
    '--host-resolver-rules=',
    '--force-webrtc-ip-handling-policy=',
  ];
  const strippedExact = new Set([
    '--no-proxy-server',
    '--proxy-auto-detect',
    '--disable-quic',
  ]);

  let writeIdx = 0;
  for (let i = 0; i < chromeArguments.length; i++) {
    const arg = chromeArguments[i];
    if (typeof arg !== 'string') continue;
    if (strippedExact.has(arg) || strippedPrefixes.some((prefix) => arg.startsWith(prefix))) {
      continue;
    }
    if (arg.startsWith('--disable-features=')) {
      const features = arg
        .slice('--disable-features='.length)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      disabledFeatures.push(...features);
      continue;
    }
    chromeArguments[writeIdx++] = arg;
  }
  chromeArguments.length = writeIdx;

  for (const feature of egressDisabledFeatures) {
    if (!disabledFeatures.includes(feature)) disabledFeatures.push(feature);
  }
  const allowedHosts = collectAllowedLoopbackHosts(allowedLoopbackHosts);
  const bypassList = allowedHosts.length > 0
    ? `<-loopback>;${allowedHosts.join(';')}`
    : '<-loopback>';

  chromeArguments.push(
    `--proxy-server=${trimmedProxy}`,
    `--proxy-bypass-list=${bypassList}`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    '--disable-quic',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    `--disable-features=${disabledFeatures.join(',')}`,
  );
  return chromeArguments;
}

globalThis.__hfApplyRenderEgressProxyArgs = applyRenderEgressProxyArgs;
globalThis.__hfRegisterRenderLoopbackPort = registerRenderAllowedLoopbackHost;
ensureAllowedLoopbackRegistry();

function replace(source, before, after, count = 1) {
  if (source.split(before).length - 1 !== count) {
    throw new Error('Unsupported Hyperframes capture code; review the pinned 0.9.7 compatibility fix');
  }
  return source.replaceAll(before, after);
}

// shortcut: patch only the pinned engine in memory; remove when upstream handles current canvas APIs and socket-buffer exhaustion.
export function fixCaptureModule(url, source, options = {}) {
  if (chromeLauncher.test(url)) {
    let patched = source;
    if (process.platform === 'darwin') {
      // Chrome's desktop search can register a menu bar icon even in headless mode.
      const anchor = '        const disabledFeatures = [';
      if (patched.split(anchor).length !== 2) {
        process.emitWarning('OpenMotion could not disable Chrome desktop search because the Puppeteer launcher has changed.');
      } else {
        patched = patched.replace(anchor, anchor + "\n            'OmniboxEverywhere',");
      }
    }
    const returnAnchor = '        return {\n            executablePath: chromeExecutable,\n            args: chromeArguments,';
    if (patched.split(returnAnchor).length === 2) {
      patched = patched.replace(
        returnAnchor,
        `        if (process.env.HYPERFRAMES_RENDER_EGRESS_PROXY_URL) {
            const __hfApplyRenderEgressProxyArgs = globalThis.__hfApplyRenderEgressProxyArgs;
            if (typeof __hfApplyRenderEgressProxyArgs !== 'function') {
                throw new Error('RENDER_EGRESS_PROXY_HOOK_MISSING');
            }
            __hfApplyRenderEgressProxyArgs(chromeArguments, process.env.HYPERFRAMES_RENDER_EGRESS_PROXY_URL, globalThis.__hfRenderAllowedLoopbackHosts);
        }
${returnAnchor}`,
      );
    } else if (options.requireEgressProxy ?? Boolean(runtimeEnv.source.HYPERFRAMES_RENDER_EGRESS_PROXY_URL)) {
      throw new Error('Unsupported Puppeteer ChromeLauncher code; cannot enforce render egress proxy');
    }
    return patched;
  }
  if (url.endsWith('/node_modules/hyperframes/dist/chunk-IAZ2A7D6.js')) {
    source = replace(
      source,
      '  return {\n    args: chromeArgs,\n    executablePath: headlessShell,',
      `  let effectiveChromeArgs = chromeArgs;
  if (process.env.HYPERFRAMES_RENDER_EGRESS_PROXY_URL) {
    if (typeof globalThis.__hfApplyRenderEgressProxyArgs !== "function") {
      throw new Error("RENDER_EGRESS_PROXY_HOOK_MISSING");
    }
    effectiveChromeArgs = globalThis.__hfApplyRenderEgressProxyArgs([...chromeArgs], process.env.HYPERFRAMES_RENDER_EGRESS_PROXY_URL, globalThis.__hfRenderAllowedLoopbackHosts);
  }
  return {
    args: effectiveChromeArgs,
    executablePath: headlessShell,`,
    );
    source = replace(
      source,
      `async function createCaptureSession(serverUrl, outputDir, options, onBeforeCapture = null, config) {
  if (!existsSync3(outputDir)) mkdirSync(outputDir, { recursive: true });`,
      `async function createCaptureSession(serverUrl, outputDir, options, onBeforeCapture = null, config) {
  const __hfReleaseSessionLoopback = globalThis.__hfRegisterRenderLoopbackPort?.(serverUrl) ?? (() => {});
  try {
  if (!existsSync3(outputDir)) mkdirSync(outputDir, { recursive: true });`,
    );
    source = replace(
      source,
      `  return constructCaptureSessionWithRollback({
    browserLease,
    serverUrl,
    outputDir,
    options,
    onBeforeCapture,
    config,
    useDrawElement,
    requiresWebGpu,
    softwareWebGpu: usesSoftwareWebGpu(requiresWebGpu, gpuConfig)
  });
}`,
      `  const __hfSession = await constructCaptureSessionWithRollback({
    browserLease,
    serverUrl,
    outputDir,
    options,
    onBeforeCapture,
    config,
    useDrawElement,
    requiresWebGpu,
    softwareWebGpu: usesSoftwareWebGpu(requiresWebGpu, gpuConfig)
  });
  if (__hfSession && typeof __hfSession === "object") {
    __hfSession.__hfReleaseLoopback = __hfReleaseSessionLoopback;
  } else {
    __hfReleaseSessionLoopback();
  }
  return __hfSession;
  } catch (error) {
    __hfReleaseSessionLoopback();
    throw error;
  }
}`,
    );
    source = replace(
      source,
      `async function closeCaptureSession(session) {
  if (session.chromeMemory) {`,
      `async function closeCaptureSession(session) {
  try {
  if (session.chromeMemory) {`,
    );
    source = replace(
      source,
      `  session.isInitialized = false;
}
function prepareCaptureSessionForReuse(`,
      `  session.isInitialized = false;
  } finally {
    session?.__hfReleaseLoopback?.();
    if (session && typeof session === "object") session.__hfReleaseLoopback = void 0;
  }
}
function prepareCaptureSessionForReuse(`,
    );
    source = replace(
      source,
      `    const server = serve({ fetch: app.fetch, port }, (info) => {
      const actualPort = info.port;
      const url = \`http://localhost:\${actualPort}\`;
      resolve2({
        url,
        port: actualPort,
        close: () => server.close()
      });
    });`,
      `    const server = serve({ fetch: app.fetch, port }, (info) => {
      const actualPort = info.port;
      const url = \`http://localhost:\${actualPort}\`;
      const releaseLoopback = globalThis.__hfRegisterRenderLoopbackPort?.(actualPort) ?? (() => {});
      if (server.listening) server.once("close", releaseLoopback);
      else releaseLoopback();
      resolve2({
        url,
        port: actualPort,
        close: () => {
          releaseLoopback();
          server.close();
        }
      });
    });`,
    );
    source = replace(
      source,
      `async function listenOnBrowserSafePort(server, host) {
  await listenOnce(server, host);
  return settleOnBrowserSafePort(server, host);
}`,
      `async function listenOnBrowserSafePort(server, host) {
  await listenOnce(server, host);
  const boundPort = await settleOnBrowserSafePort(server, host);
  if (host === "127.0.0.1" || host === "localhost") {
    const releaseLoopback = globalThis.__hfRegisterRenderLoopbackPort?.(boundPort) ?? (() => {});
    if (server.listening) server.once("close", releaseLoopback);
    else releaseLoopback();
  }
  return boundPort;
}`,
    );
    source = replace(source, '      canvas.setAttribute("layoutsubtree", "");',
      `      canvas.setAttribute("layoutsubtree", "");
      if ("content" in HTMLCanvasElement.prototype) {
        canvas.setAttribute("content", "drawable");
        root.setAttribute("drawable", "");
      }`);
    // Fail readiness and post-capture warning collection on missing project-local scripts or owned script errors.
    source = replace(
      source,
      'function recordSubTimelineWarning(session, timeoutMs) {\n  const outcome = session.subTimelineWaitOutcome;\n  if (outcome === "ready" || !outcome) return;',
      `function collectOwnedScriptFailures(session) {
  const localPrefix = session.serverUrl ? \`\${session.serverUrl}/\` : "";
  const localScriptFailures = (session.scriptLoadFailures ?? []).filter(
    (u) => typeof u === "string" && ((localPrefix && u.startsWith(localPrefix)) || u.startsWith("runtime-error:"))
  );
  return [...localScriptFailures, ...(session.pageErrors ?? [])];
}
function recordOwnedScriptFailureWarning(session, timeoutMs) {
  if (session.isolatedCompositions?.length > 0) return false;
  if (session.warnings.some((w) => w.code === "sub_timeline_script_failure")) return false;
  const readyFailures = collectOwnedScriptFailures(session);
  if (readyFailures.length === 0) return false;
  recordCaptureWarnings(session, [
    {
      code: "sub_timeline_script_failure",
      message: \`A composition script failed during render (\${readyFailures.join(", ")}).\`,
      details: {
        timeoutMs,
        sources: readyFailures,
        pendingCompositionIds: []
      }
    }
  ]);
  return true;
}
function recordSubTimelineWarning(session, timeoutMs) {
  const outcome = session.subTimelineWaitOutcome;
  if (outcome === "ready" || !outcome) {
    if (recordOwnedScriptFailureWarning(session, timeoutMs)) {
      const failed = session.warnings.filter((w) => w.code === "sub_timeline_script_failure");
      session.options?.onSubTimelineScriptFailure?.(failed);
    }
    return;
  }`,
    );
    source = replace(
      source,
      '    warnings: cloneCaptureWarnings(session.warnings),',
      '    warnings: (recordOwnedScriptFailureWarning(session, 0), cloneCaptureWarnings(session.warnings)),',
    );
    return replace(source, 'var TRANSIENT_BROWSER_ERROR_PATTERNS = [',
      'var TRANSIENT_BROWSER_ERROR_PATTERNS = [\n  /net::ERR_NO_BUFFER_SPACE\\b/i,');
  }
  if (!url.endsWith('/node_modules/hyperframes/dist/chunk-Y2R4N6HQ.js')) return source;
  source = replace(
    source,
    `      bound.then((boundPort) => {
        resolve11({
          url: \`http://localhost:\${boundPort}\`,
          port: boundPort,
          addPreHeadScript: (script) => {
            preHeadScripts.push(script);
          },
          close: () => {
            for (const socket of connections) socket.destroy();
            connections.clear();
            server.close();
          }
        });
      }, reject);`,
    `      bound.then((boundPort) => {
        const releaseLoopback = globalThis.__hfRegisterRenderLoopbackPort?.(boundPort) ?? (() => {});
        if (server.listening) server.once("close", releaseLoopback);
        else releaseLoopback();
        resolve11({
          url: \`http://localhost:\${boundPort}\`,
          port: boundPort,
          addPreHeadScript: (script) => {
            preHeadScripts.push(script);
          },
          close: () => {
            releaseLoopback();
            for (const socket of connections) socket.destroy();
            connections.clear();
            server.close();
          }
        });
      }, reject);`,
  );
  source = replace(source,
    '      if (options.allowRetry && isTransientCaptureRetryEligible(failure.kind, remaining, transientRetriesUsed)) {',
    `      const bufferExhaustion = failure.kind === "transient_browser" && /net::ERR_NO_BUFFER_SPACE\\b/i.test(failure.message);
      if (bufferExhaustion && transientRetriesUsed >= MAX_TRANSIENT_CAPTURE_RETRIES) {
        options.log.warn("[Render] Socket buffers remain unavailable after the automatic retry. Close unused applications or other exports, then retry the export (CLI: --workers 1).", { error: failure.message });
        throw error;
      }
      if (options.allowRetry && isTransientCaptureRetryEligible(failure.kind, remaining, transientRetriesUsed)) {`);
  source = replace(source,
    `        transientRetriesUsed++;
        options.log.warn(
          "[Render] Transient browser failure during capture; retrying once with a fresh session.",`,
    `        transientRetriesUsed++;
        const nextWorkers = bufferExhaustion ? getNextRetryWorkerCount(currentWorkers) : currentWorkers;
        options.log.warn(
          bufferExhaustion
            ? "[Render] Socket buffers unavailable; retrying once with fewer workers and fresh sessions."
            : "[Render] Transient browser failure during capture; retrying once with a fresh session.",`);
  source = replace(source,
    `            workers: currentWorkers,
            missingFrames: remainingCount,
            transientRetriesUsed,`,
    `            workers: currentWorkers,
            nextWorkers,
            missingFrames: remainingCount,
            transientRetriesUsed,`);
  source = replace(source,
    `        pendingTransientRetry = true;
        continue;`,
    `        pendingTransientRetry = true;
        currentWorkers = nextWorkers;
        continue;`);
  // Reuse the initialization retry budget only when reducing parallelism is possible.
  source = replace(source,
    String.raw`/\bNetwork\.enable timed out/i.test(failure.message)`,
    String.raw`(/\bNetwork\.enable timed out/i.test(failure.message) || (currentWorkers > 1 && /\bPage\.captureScreenshot timed out/i.test(failure.message)))`);
  source = replace(source, 'Browser initialization timed out; retrying once with fresh sessions.',
    'Browser capture timed out before producing a frame; retrying once with fresh sessions.');
  return replace(source,
    'Capture attempt made no forward progress; composition is likely structurally broken, not retrying.',
    'Capture attempt produced no frames; see the capture error for the cause. No further automatic retry is available.', 2);
}

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!/\/node_modules\/hyperframes\/dist\/chunk-(?:IAZ2A7D6|Y2R4N6HQ)\.js$/.test(url) &&
        !chromeLauncher.test(url)) return loaded;
    return { ...loaded, source: fixCaptureModule(url, typeof loaded.source === 'string' ? loaded.source : Buffer.from(loaded.source).toString('utf8')) };
  },
});
