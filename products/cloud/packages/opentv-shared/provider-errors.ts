import { BRAND } from './brand.ts';
import type { ProviderConnectionErrorCode, ProviderKind, ProviderTestResult } from './types.ts';

const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

const TIMEOUT_ERROR_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

const CONNECTION_REFUSED_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'UND_ERR_SOCKET',
]);

const DNS_ERROR_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_NONAME',
  'EAI_FAIL',
]);

const NETWORK_UNREACHABLE_CODES = new Set([
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTDOWN',
  'UND_ERR_CONNECT',
]);

export function extractSafeEndpointTarget(baseUrl?: string): string | undefined {
  const trimmed = baseUrl?.trim();
  if (!trimmed || /^h3c:\/\//i.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.host || undefined;
  } catch {
    return undefined;
  }
}

export function isLocalProviderEndpoint(kind?: ProviderKind, baseUrl?: string): boolean {
  if (kind === 'local-video') return true;
  const trimmed = baseUrl?.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('127.') ||
      host.endsWith('.local') ||
      host.endsWith('.localhost')
    );
  } catch {
    return false;
  }
}

export function sanitizeProviderErrorMessage(raw: string, secretToStrip?: string): string {
  let out = raw;
  const secret = secretToStrip?.trim();
  if (secret) {
    out = out.split(secret).join('[redacted]');
  }
  out = out
    .replace(/(?:Bearer|Key)\s+\S+/gi, '[redacted]')
    .replace(/\b(?:https?|h3c):\/\/\S+/gi, (match) => extractSafeEndpointTarget(match) ?? '[url]')
    .replace(/[^\s/@:]+:[^\s/@]+@[^\s/]+/g, '[redacted]')
    .replace(/(?:\/Users\/|\/home\/|\/private\/|\/tmp\/|\/var\/|[A-Za-z]:\\)[^\s'")]+/g, '[path]');
  return out.trim();
}

function collectErrorSignals(error: unknown): {
  codes: Set<string>;
  names: Set<string>;
  messages: string[];
} {
  const codes = new Set<string>();
  const names = new Set<string>();
  const messages: string[] = [];
  const visited = new Set<unknown>();

  const walk = (node: unknown, depth: number): void => {
    if (node == null || depth > 8 || visited.has(node)) return;
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (trimmed) messages.push(trimmed);
      return;
    }
    if (typeof node !== 'object') return;
    visited.add(node);

    const rec = node as {
      code?: unknown;
      errno?: unknown;
      name?: unknown;
      message?: unknown;
      cause?: unknown;
      errors?: unknown;
    };
    if (typeof rec.code === 'string' && rec.code.trim()) codes.add(rec.code.trim());
    if (typeof rec.errno === 'string' && rec.errno.trim()) codes.add(rec.errno.trim());
    if (typeof rec.name === 'string' && rec.name.trim()) names.add(rec.name.trim());
    if (typeof rec.message === 'string' && rec.message.trim()) messages.push(rec.message.trim());

    if (rec.cause !== undefined) walk(rec.cause, depth + 1);
    if (Array.isArray(rec.errors)) {
      for (const child of rec.errors) walk(child, depth + 1);
    }
  };

  walk(error, 0);
  return { codes, names, messages };
}

export function classifyProviderConnectionError(error: unknown): ProviderConnectionErrorCode | null {
  const { codes, names, messages } = collectErrorSignals(error);
  const joined = messages.join(' | ');

  if (
    codes.has('ERR_INVALID_URL') ||
    /\binvalid url\b|\bfailed to parse url\b|\bincludes credentials\b|\bunknown scheme\b|\bcannot be constructed from a url\b/i.test(
      joined,
    )
  ) {
    return 'invalid_url';
  }

  for (const code of codes) {
    if (TIMEOUT_ERROR_CODES.has(code)) return 'timeout';
  }
  if (
    names.has('TimeoutError') ||
    names.has('AbortError') ||
    /\btimed?\s*out\b|\btimeout\b|\bETIMEDOUT\b|\bUND_ERR_(?:CONNECT|HEADERS|BODY)_TIMEOUT\b|\boperation was aborted\b/i.test(
      joined,
    )
  ) {
    return 'timeout';
  }

  for (const code of codes) {
    if (CONNECTION_REFUSED_CODES.has(code)) return 'connection_refused';
  }
  if (/\bECONNREFUSED\b|\bconnection refused\b|\bECONNRESET\b/i.test(joined)) {
    return 'connection_refused';
  }

  for (const code of codes) {
    if (DNS_ERROR_CODES.has(code)) return 'dns_not_found';
  }
  if (/\bENOTFOUND\b|\bEAI_AGAIN\b|\bEAI_NONAME\b|\bgetaddrinfo\b|\bcould not resolve host\b/i.test(joined)) {
    return 'dns_not_found';
  }

  for (const code of codes) {
    if (TLS_ERROR_CODES.has(code) || code.startsWith('ERR_TLS_')) return 'tls_error';
  }
  if (
    /\b(?:self[- ]signed|unable to verify|cert(?:ificate)?\s+(?:has expired|not yet valid|invalid)|tls\s+handshake|ssl\s+error|ERR_TLS_)\b/i.test(
      joined,
    )
  ) {
    return 'tls_error';
  }

  for (const code of codes) {
    if (NETWORK_UNREACHABLE_CODES.has(code)) return 'network_unreachable';
  }
  if (
    /\bfetch failed\b|\bfailed to fetch\b|\bnetworkerror when attempting to fetch resource\b|\bload failed\b|\bEHOSTUNREACH\b|\bENETUNREACH\b/i.test(
      joined,
    )
  ) {
    return 'network_unreachable';
  }

  return null;
}

export interface FormatProviderConnectionErrorOptions {
  code: ProviderConnectionErrorCode;
  locale: 'zh-CN' | 'en';
  providerKind?: ProviderKind;
  target?: string;
  isLocal?: boolean;
}

export function formatProviderConnectionError(opts: FormatProviderConnectionErrorOptions): string {
  const { code, locale, providerKind, target } = opts;
  const isLocalVideo = providerKind === 'local-video';
  const local = Boolean(opts.isLocal || isLocalVideo);

  if (locale === 'zh-CN') {
    const suffix = target ? `（${target}）` : '';
    switch (code) {
      case 'connection_refused':
      case 'network_unreachable':
        if (isLocalVideo) {
          return `无法连接到本地服务${suffix}，请先完成一键启动或检查服务地址。`;
        }
        if (local) {
          return `无法连接到本地服务${suffix}，请确认本地服务已启动或检查服务地址。`;
        }
        return `无法连接到供应商服务${suffix}，请检查服务地址与网络连通性。`;
      case 'dns_not_found':
        return `无法解析服务域名${suffix}，请检查服务地址（Base URL）与网络连接。`;
      case 'timeout':
        if (isLocalVideo) {
          return `连接本地服务超时${suffix}，请确认本地服务已启动并正常运行，或稍后重试。`;
        }
        if (local) {
          return `连接本地服务超时${suffix}，请确认本地服务正常运行或检查服务地址。`;
        }
        return `连接供应商服务超时${suffix}，请检查网络连通性、代理设置或稍后重试。`;
      case 'tls_error':
        return `与服务建立安全连接（TLS/证书）失败${suffix}，请检查服务地址与证书配置。`;
      case 'invalid_url':
        return '服务地址（Base URL）格式无效，请输入不含内嵌凭据的完整 http:// 或 https:// 地址。';
    }
  }

  const suffix = target ? ` (${target})` : '';
  switch (code) {
    case 'connection_refused':
    case 'network_unreachable':
      if (isLocalVideo) {
        return `Cannot connect to local service${suffix}. Launch the local service first or check the Base URL.`;
      }
      if (local) {
        return `Cannot connect to local service${suffix}. Make sure the local service is running and check the Base URL.`;
      }
      return `Cannot reach provider endpoint${suffix}. Check the Base URL and network connectivity.`;
    case 'dns_not_found':
      return `Could not resolve host${suffix}. Check the Base URL and your network connection.`;
    case 'timeout':
      if (local) {
        return `Connection to local service timed out${suffix}. Verify the local service is running and try again.`;
      }
      return `Connection to provider timed out${suffix}. Check your network or proxy settings and try again.`;
    case 'tls_error':
      return `TLS/SSL handshake failed${suffix}. Check the Base URL and certificate configuration.`;
    case 'invalid_url':
      return 'Invalid Base URL format. Enter a full http:// or https:// URL without embedded credentials.';
  }
}

export function buildProviderConnectionFailure(
  error: unknown,
  opts: {
    providerKind?: ProviderKind;
    baseUrl?: string;
    apiKey?: string;
    latencyMs?: number;
  },
): ProviderTestResult {
  const code = classifyProviderConnectionError(error);
  const target = extractSafeEndpointTarget(opts.baseUrl);
  const isLocal = isLocalProviderEndpoint(opts.providerKind, opts.baseUrl);

  if (code) {
    const zh = formatProviderConnectionError({
      code,
      locale: 'zh-CN',
      providerKind: opts.providerKind,
      target,
      isLocal,
    });
    const en = formatProviderConnectionError({
      code,
      locale: 'en',
      providerKind: opts.providerKind,
      target,
      isLocal,
    });
    return {
      ok: false,
      message: `${zh} ${en}`,
      errorCode: code,
      ...(target ? { errorTarget: target } : {}),
      isLocalEndpoint: isLocal,
      ...(opts.latencyMs !== undefined ? { latencyMs: opts.latencyMs } : {}),
    };
  }

  const raw = error instanceof Error ? error.message : String(error);
  if (/invalid header value|headers\.append/i.test(raw)) {
    return {
      ok: false,
      message: 'Invalid API key.',
      ...(opts.latencyMs !== undefined ? { latencyMs: opts.latencyMs } : {}),
    };
  }
  const cleaned = sanitizeProviderErrorMessage(raw, opts.apiKey) || 'Connection failed.';
  return {
    ok: false,
    message: cleaned,
    ...(opts.latencyMs !== undefined ? { latencyMs: opts.latencyMs } : {}),
  };
}

export function formatProviderTestFailureMessage(
  result: Pick<ProviderTestResult, 'message' | 'errorCode' | 'errorTarget' | 'isLocalEndpoint'>,
  opts: {
    providerKind?: ProviderKind;
    baseUrl?: string;
    isZh: boolean;
  },
): string {
  const locale = opts.isZh ? 'zh-CN' : 'en';
  const target = result.errorTarget ?? extractSafeEndpointTarget(opts.baseUrl);
  const isLocal = result.isLocalEndpoint ?? isLocalProviderEndpoint(opts.providerKind, opts.baseUrl);

  if (result.errorCode) {
    return formatProviderConnectionError({
      code: result.errorCode,
      locale,
      providerKind: opts.providerKind,
      target,
      isLocal,
    });
  }

  const inferred = classifyProviderConnectionError(result.message);
  if (inferred) {
    return formatProviderConnectionError({
      code: inferred,
      locale,
      providerKind: opts.providerKind,
      target,
      isLocal,
    });
  }

  const raw = result.message?.trim() ?? '';
  if (opts.isZh) {
    if (raw === 'Invalid API key.') {
      return 'API Key 格式无效，请检查是否包含换行或非法字符。';
    }
    if (raw === 'Failed to fetch the model catalog.' || raw === 'Catalog request failed or returned 0 models.') {
      return '无法获取模型目录，请检查 API Key、服务地址和网络连接。';
    }
  }
  return raw || (opts.isZh ? '连接失败，请检查配置与网络连接。' : 'Connection failed.');
}

export function formatLocalApiError(error: unknown, isZh: boolean, fallback: string): string {
  const inferred = classifyProviderConnectionError(error);
  if (inferred) {
    return isZh
      ? `无法连接到本地 ${BRAND.displayName} 服务，请确认服务正在运行后重试。`
      : `Cannot reach the local ${BRAND.displayName} server. Make sure it is running and try again.`;
  }
  const msg = error instanceof Error ? sanitizeProviderErrorMessage(error.message) : '';
  return msg || fallback;
}
