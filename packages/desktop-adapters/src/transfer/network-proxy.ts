import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * Band 2 (transfer): Custom PEM CA HTTPS client & minimal PAC directive parser
 * backing enterprise proxy/MitM verification without touching sibling Band 2 modules.
 */
export interface PacProxyRoute {
  readonly kind: "DIRECT" | "PROXY";
  readonly host?: string | undefined;
  readonly port?: number | undefined;
}

export interface HttpsGetResult {
  readonly statusCode: number;
  readonly body: string;
}

export function parsePacProxyDirective(pacScript: string): PacProxyRoute {
  const proxyMatch = /PROXY\s+([A-Za-z0-9.-]+):(\d{1,5})/.exec(pacScript);
  if (proxyMatch?.[1] !== undefined && proxyMatch[2] !== undefined) {
    return {
      kind: "PROXY",
      host: proxyMatch[1],
      port: Number(proxyMatch[2]),
    };
  }
  return { kind: "DIRECT" };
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
