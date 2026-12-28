import { parsePacProxyDirective } from "@open-design/desktop-adapters";
import { CapabilityDenied } from "./ipc-transport.js";

export async function systemProxy(resolve: (url: string) => Promise<string>, url: string): Promise<string | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([resolve(url), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error("Proxy resolution timed out")), 3000);
    })]);
    if (!result) return;
    const route = parsePacProxyDirective(result);
    if (route.kind === "DIRECT") return;
    if (route.kind === "PROXY" || route.kind === "HTTPS")
      return (route.kind === "HTTPS" ? "https://" : "http://") + route.host + ":" + route.port;
    throw Error("Unsupported proxy transport");
  } catch {
    throw new CapabilityDenied("TRANSIENT_IO");
  } finally { clearTimeout(timer); }
}
