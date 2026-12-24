import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * Band 2 (transfer): Custom PEM CA HTTPS client & strict proxy directive parser
 * backing enterprise proxy/MitM verification without touching sibling Band 2 modules.
 */
export interface PacProxyRoute {
  readonly kind: "DIRECT" | "PROXY" | "HTTPS" | "SOCKS" | "SOCKS4" | "SOCKS5";
  readonly host?: string | undefined;
  readonly port?: number | undefined;
}

export interface HttpsGetResult {
  readonly statusCode: number;
  readonly body: string;
}

const CONSTANT_PAC_WRAPPER_RE =
  /^\s*function\s+FindProxyForURL\s*\(\s*(?:[A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)?)?\s*\)\s*\{\s*return\s+(?:"([^"\\\r\n]+)"|'([^'\\\r\n]+)')\s*;?\s*\}\s*$/;

const SINGLE_PROXY_DIRECTIVE_RE =
  /^(PROXY|HTTPS|SOCKS|SOCKS4|SOCKS5)\s+(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?):([1-9]\d{0,4})$/i;

function parseSingleDirective(rawSegment: string): PacProxyRoute {
  const segment = rawSegment.trim();
  if (segment.length === 0) {
    throw new Error("Empty proxy directive segment");
  }
  if (/^DIRECT$/i.test(segment)) {
    return { kind: "DIRECT" };
  }
  const match = SINGLE_PROXY_DIRECTIVE_RE.exec(segment);
  if (match === null) {
    throw new Error(`Invalid proxy directive: '${segment}'`);
  }
  const kind = match[1]!.toUpperCase() as Exclude<PacProxyRoute["kind"], "DIRECT">;
  const host = match[2]!;
  const port = Number(match[3]!);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`Invalid proxy port in directive: '${segment}'`);
  }
  return { kind, host, port };
}

/**
 * Parses Chromium `session.resolveProxy()` directive chains in priority order
 * (e.g. `DIRECT; PROXY corp:8080`, `HTTPS proxy.corp:443`, `SOCKS5 proxy.corp:1080`),
 * or an unconditional constant `function FindProxyForURL() { return "<directives>"; }` wrapper.
 * Rejects comments, conditional JS branches, arbitrary scripts, and out-of-range ports.
 */
export function parsePacProxyDirective(directiveOrConstantPac: string): PacProxyRoute {
  const trimmed = directiveOrConstantPac.trim();
  if (trimmed.length === 0 || trimmed.includes("//") || trimmed.includes("/*") || trimmed.includes("*/")) {
    throw new Error("Refusing empty or commented proxy directive");
  }

  let directiveList = trimmed;
  const constantPacMatch = CONSTANT_PAC_WRAPPER_RE.exec(trimmed);
  if (constantPacMatch !== null) {
    directiveList = (constantPacMatch[1] ?? constantPacMatch[2] ?? "").trim();
  }

  if (directiveList.length === 0) {
    throw new Error("Empty proxy directive list");
  }

  const segments = directiveList
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new Error("No valid proxy directives found");
  }

  // Validate every directive in the chain and return the first in strict priority order.
  const parsed = segments.map(parseSingleDirective);
  return parsed[0]!;
}

export async function fetchHttpText(url: string): Promise<HttpsGetResult> {
  return await new Promise<HttpsGetResult>((resolve, reject) => {
    const req = httpRequest(url, { method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          statusCode: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

export async function httpsGetWithCustomCa(
  url: string,
  extraCaPem?: string,
): Promise<HttpsGetResult> {
  return await new Promise<HttpsGetResult>((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: "GET",
        rejectUnauthorized: true,
        ...(extraCaPem !== undefined ? { ca: extraCaPem } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}
