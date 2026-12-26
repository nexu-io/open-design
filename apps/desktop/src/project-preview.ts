import { randomUUID } from "node:crypto";
import { BrowserWindow, dialog, shell, type Session } from "electron";
import { fireAndLog } from "@open-design/desktop-adapters";
import { browserTarget } from "./external-link.js";
import { displayName } from "./next-identity.js";

const previews = new WeakMap<BrowserWindow, BrowserWindow>();

// Use the same short-lived project scope as the web preview. Only the
// authenticated editor asks for it. The viewer never needs a login cookie.
async function previewUrl(profile: Session, raw: string, signal: AbortSignal): Promise<string> {
  const url = new URL(raw);
  const match = /^(\/studio|)\/api\/projects\/([^/]+)\/(?:raw|powered)(?:\/(.+))?$/.exec(url.pathname);
  if (!match) throw Error("Invalid project path");
  const file = match[3] ? decodeURIComponent(match[3]) : url.searchParams.get("path");
  if (!file) throw Error("Missing file");
  if (!match[3]) url.searchParams.delete("path");
  const project = "/api/projects/" + match[2];
  const endpoint = url.origin + match[1] + project + "/preview-url?file=" + encodeURIComponent(file);
  const response = await profile.fetch(endpoint, { credentials: "include", cache: "no-store", redirect: "error", signal });
  if (!response.ok) throw Error("Preview unavailable");
  const result = await response.json() as { url?: string; opaqueOrigin?: boolean };
  const prefix = project + "/preview/";
  const scoped = result.url?.startsWith(prefix) && /^([\w-]{8,128})\/(.+)$/.exec(result.url.slice(prefix.length));
  if (result.opaqueOrigin !== true || !scoped || decodeURIComponent(scoped[2]!) !== file) throw Error("Invalid preview scope");
  const directory = match[1] + prefix + scoped[1] + "/";
  url.pathname = directory + scoped[2];
  if (!url.pathname.startsWith(directory)) throw Error("Invalid preview path");
  return url.href;
}

export function openProjectPreview(owner: BrowserWindow, url: string, zh: boolean): void {
  previews.get(owner)?.destroy();
  const source = owner.webContents;
  const win = new BrowserWindow({
    parent: owner, show: false,
    webPreferences: {
      partition: "preview-" + randomUUID(), sandbox: true, contextIsolation: true,
      nodeIntegration: false, navigateOnDragDrop: false, spellcheck: false,
    },
  });
  previews.set(owner, win);
  const view = win.webContents;
  const profile = view.session;
  profile.setPermissionCheckHandler(() => false);
  profile.setPermissionRequestHandler((_, __, respond) => respond(false));
  profile.on("will-download", event => event.preventDefault());
  // This fresh in-memory partition has no editor webRequest listeners.
  // Preserve the server policy and require an opaque origin even on errors.
  let assets: string | undefined;
  profile.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (request, done) => {
    // connect-src does not cover requests made via image or script tags.
    done({ cancel: assets ? !request.url.startsWith(assets) : request.resourceType !== "mainFrame" });
  });
  profile.webRequest.onHeadersReceived(({ resourceType, responseHeaders, url }, done) => {
    if (resourceType !== "mainFrame") return done({});
    assets = /^https?:\/\/[^/]+\/(?:studio\/)?api\/projects\/[^/]+\/preview\/[\w-]+\//.exec(url)?.[0];
    if (!assets) return done({ cancel: true });
    const headers = responseHeaders ?? {};
    const key = Object.keys(headers).find(k => k.toLowerCase() === "content-security-policy") ?? "Content-Security-Policy";
    headers[key] = [...(headers[key] ?? []),
      "sandbox allow-scripts; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'"];
    headers["Referrer-Policy"] = ["no-referrer"];
    done({ responseHeaders: headers });
  });
  const abort = new AbortController();
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  source.once("destroyed", close);
  source.once("did-navigate", close);
  win.once("closed", () => {
    abort.abort();
    source.off("destroyed", close);
    source.off("did-navigate", close);
    previews.delete(owner);
  });
  view.on("will-redirect", event => event.preventDefault());
  view.on("will-frame-navigate", event => event.preventDefault());
  view.setWindowOpenHandler(() => ({ action: "deny" }));
  // Sandboxed documents cannot open popups. Forward only native link clicks.
  let hovered = "", pressed = "";
  view.on("update-target-url", (_, target) => { hovered = target; });
  view.on("before-mouse-event", (_, input) => {
    if (input.button !== "left") return;
    if (input.type === "mouseDown") pressed = hovered;
    if (input.type !== "mouseUp" || pressed !== hovered || !win.isFocused()) return;
    pressed = "";
    const link = browserTarget(hovered);
    if (link && !link.billing) fireAndLog(shell.openExternal(link.url), "preview_link");
  });
  win.once("ready-to-show", () => win.show());
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]);
  fireAndLog(previewUrl(source.session, url, signal).then(target => {
    if (!abort.signal.aborted) return win.loadURL(target);
    return;
  }).catch(() => {
    if (abort.signal.aborted) return;
    close();
    dialog.showErrorBox(displayName, zh ? "无法打开预览，请在项目中重试。" : "Cannot open preview. Retry from the project.");
  }), "preview");
}
