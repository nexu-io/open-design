import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { once } from "node:events";

export async function serveRelease(root = new URL("../dist/", import.meta.url)) {
  const requests = [];
  const server = createServer((request, response) => {
    response.setHeader("Connection", "close");
    const url = new URL(request.url, origin);
    const file = new URL("." + url.pathname, root);
    if (file.href.startsWith(root.href) && file.pathname.endsWith(".json")) {
      try {
        const data = readFileSync(file);
        response.writeHead(200, { "content-type": "application/json" }).end(data);
        return;
      } catch {
        response.writeHead(404).end();
        return;
      }
    }
    requests.push(url);
    response.writeHead(503, { "content-type": "application/json" }).end('{"error":"Unavailable"}');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  // Execute unchanged release chunks with their browser URL so import.meta.url
  // points at the same local files as the product's JSON requests.
  const hooks = registerHooks({
    resolve(id, context, next) {
      const parent = context.parentURL;
      if (parent?.startsWith(origin + "/")) {
        const local = new URL("." + new URL(parent).pathname, root);
        context = { ...context, parentURL: local.href };
      }
      const result = next(id, context);
      if (!result.url.startsWith(root.href)) return result;
      return { ...result, url: origin + "/" + result.url.slice(root.href.length) };
    },
    load(url, context, next) {
      if (!url.startsWith(origin + "/")) return next(url, context);
      const file = new URL("." + new URL(url).pathname, root);
      return { format: "module", source: url.endsWith(".css") ? "" : readFileSync(file), shortCircuit: true };
    },
  });
  return { origin, requests, close() { hooks.deregister(); server.close(); server.closeAllConnections(); } };
}
