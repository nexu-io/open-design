import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { productApiPrefix } from "@opendesignai/contracts";
import { currentReturnToPath } from "../account/index.ts";
import { bindGameHost } from "../binding.ts";
import { gameArtifactPath, gamePortalRoot, replaceGameUrl, focusRunningTask, notifyGameBuild } from "../chrome/boundary.ts";
import {
  consumeSuperAgentHandoff,
  consumeSuperAgentHandoffEntry,
  holdSuperAgentHandoff,
  isOptimisticAutoSendHandoff,
  queueSuperAgentHandoff,
  subscribeSuperAgentHandoff,
} from "./handoff.ts";
import { openWorkspaceLink, resolveWorkspaceLink } from "./workspaceLink.ts";
import { createGameRoute, gamePage, knownPage, legacyGameRedirect, navigateShell, updateGamePage } from "./routes.ts";

function mounted(t, basePath = "/studios/game") {
  const window = new Window({ url: "https://shell.example" + basePath + "?source=feed#stage" });
  const { document } = window;
  const root = document.body.appendChild(document.createElement("main"));
  const portalRoot = root.appendChild(document.createElement("div"));
  const controller = new AbortController();
  const navigate = t.mock.fn(async () => {});
  const chrome = { navigate: t.mock.fn(async () => ({ ok: true, data: null })) };
  const notifyBuild = t.mock.fn(async () => true);
  const account = {
    subscribe: t.mock.fn(() => t.mock.fn()),
    read: () => ({ state: "signed-in", user: { id: "first" } }),
    captureChatSubmission: t.mock.fn(() => ({ binding: { owner: { user: "first" } } })),
  };
  const host = { root, portalRoot, basePath, signal: controller.signal, chrome, account, notifyBuild };
  host.route = createGameRoute({ ...host, navigate });
  const off = bindGameHost(host);
  t.after(() => { controller.abort(); off(); return window.close(); });
  return { ...host, document, controller, navigate };
}

test("Game resolves game links, conversation restores and one-shot view parameters", () => {
  const url = new URL("https://shell.example/studios/game?game=g&game=b&id=old&view=news&source=feed#stage");
  assert.equal(gamePage(url).requestedGameId, "g");
  assert.equal(gamePage(url).browseGameNews, false);
  url.searchParams.delete("game");
  assert.equal(gamePage(url).requestedGameId, "old");
  url.searchParams.delete("id");
  assert.equal(gamePage(url).browseGameNews, true);
  const chat = updateGamePage(url, { chat: "two words" });
  assert.equal(chat, "/?source=feed&chat=two+words#stage");
  assert.equal(gamePage(new URL(chat, url)).isGameStudioRoute, false);
  assert.equal(updateGamePage(new URL(chat, url), { chat: null }), "/?source=feed#stage");
});

test("the router strips only the supplied basename and rejects escaping URLs", async (t) => {
  const { route, navigate, chrome, controller } = mounted(t, "/custom/game");
  replaceGameUrl("/custom/game?source=feed#part");
  assert.deepEqual(navigate.mock.calls[0].arguments, ["/?source=feed#part", { replace: true }]);
  for (const target of ["/custom/game2", "/studios/game", "https://outside.example/custom/game"]) {
    assert.throws(() => replaceGameUrl(target), /outside/);
  }
  for (const target of ["//host", "/../other", "/%2e%2e/other", "/custom/game"]) {
    await assert.rejects(route.go(target), /Invalid/);
  }
  await route.openProject("design", "a/b");
  assert.deepEqual(chrome.navigate.mock.calls[0].arguments, [{ to: "/motion/design/projects/a%2Fb" }]);
  chrome.navigate.mock.mockImplementation(async () => ({ ok: false }));
  await assert.rejects(route.openProject("motion", "x"), /unavailable/);
  controller.abort();
  await assert.rejects(route.go("/"), { name: "AbortError" });
});

test("cross-product links hand canonical paths to the shell under any Game mount", async (t) => {
  // The shell owns the public URL of other products; the Studio site shell rewrites these paths.
  for (const basePath of ["/studios/game", "/studio/game"]) await t.test(basePath, async (t) => {
    const host = mounted(t, basePath);
    await host.route.openProject("design", "d 1");
    await host.route.openProject("motion", "m/1");
    for (const to of ["/motion/agent?mode=video", "/motion/editor", "/motion/assets/a?version=v", "/settings/brand-kit?brandKit=k"]) {
      await navigateShell(host, to);
    }
    assert.deepEqual(host.chrome.navigate.mock.calls.map(call => call.arguments[0].to), [
      "/motion/design/projects/d%201", "/motion/editor/m%2F1",
      "/motion/agent?mode=video", "/motion/editor", "/motion/assets/a?version=v", "/settings/brand-kit?brandKit=k",
    ]);
    await assert.rejects(navigateShell(host, "https://outside.example/motion"), /Invalid shell destination/);
  });
});

test("focus, portals and background notices stay inside the active Game", (t) => {
  const { document, root, portalRoot, notifyBuild } = mounted(t);
  const task = '<div class="om-sa-sidebar"><button class="om-sa-chat-row-btn"><span data-state="running"></span></button></div>';
  document.body.insertAdjacentHTML("afterbegin", task);
  assert.equal(focusRunningTask(), false);
  root.insertAdjacentHTML("beforeend", task);
  assert.equal(focusRunningTask(), true);
  assert.equal(document.activeElement, root.querySelector("button"));
  assert.equal(gamePortalRoot(), portalRoot);
  Object.defineProperty(document, "hidden", { value: true });
  notifyGameBuild("Ready", "Launch", () => "c");
  assert.deepEqual(notifyBuild.mock.calls[0].arguments, ["c", "Ready · Launch"]);
});

test("handoffs are consumed once and expire on account change or remount", (t) => {
  const { account, controller } = mounted(t);
  const next = t.mock.fn();
  subscribeSuperAgentHandoff(next);
  const payload = { prompt: "new" };
  queueSuperAgentHandoff(payload);
  holdSuperAgentHandoff({ prompt: "old" });
  assert.equal(next.mock.callCount(), 1);
  assert.equal(consumeSuperAgentHandoff(), payload);
  assert.equal(consumeSuperAgentHandoff(), null);
  queueSuperAgentHandoff({ prompt: "staged", autoSend: true, newChat: true }, { announce: false });
  assert.equal(next.mock.callCount(), 1);
  const staged = consumeSuperAgentHandoffEntry();
  assert.ok(staged);
  assert.equal(staged.payload.submission?.binding.owner.user, "first");
  assert.equal(account.captureChatSubmission.mock.callCount(), 1);
  assert.equal(isOptimisticAutoSendHandoff(staged.payload), true);
  holdSuperAgentHandoff(staged);
  const restored = consumeSuperAgentHandoffEntry();
  assert.equal(restored?.id, staged.id);
  queueSuperAgentHandoff(restored.payload);
  assert.equal(consumeSuperAgentHandoff().submission, staged.payload.submission);
  assert.equal(account.captureChatSubmission.mock.callCount(), 1);
  assert.equal(restored?.queuedAt, staged.queuedAt);
  holdSuperAgentHandoff(payload);
  account.subscribe.mock.calls[0].arguments[0]();
  assert.equal(consumeSuperAgentHandoff(), null);
  holdSuperAgentHandoff(payload);
  controller.abort();
  assert.equal(account.subscribe.mock.calls[0].result.mock.callCount(), 1);
  mounted(t);
  assert.equal(consumeSuperAgentHandoff(), null);
});

test("the gateway prefix only affects artifact recognition", () => {
  for (const path of ["assets/a/versions/v/file", "games/g/play/index.html", "super-agent/file-content"]) {
    const gateway = new URL(path, "https://shell.example/api/game/");
    const historical = new URL(path, "https://studio.example/motion-api/");
    assert.equal(gameArtifactPath(gateway.pathname), new URL(path, "https://studio.example/api/").pathname);
    assert.equal(gameArtifactPath(historical.pathname), historical.pathname);
  }
  const unrelated = new URL("https://studio.example/api/games/g/play");
  assert.equal(gameArtifactPath(unrelated.pathname), unrelated.pathname);
});

test("chat links preserve the shell presentation and use the product router only for Game", async (t) => {
  const { route, navigate, chrome } = mounted(t);
  const current = route.current().href;
  const target = resolveWorkspaceLink("/settings/models?embed=1&sidebar=hidden", current);
  assert.equal(target.search, "");
  await openWorkspaceLink(target);
  assert.deepEqual(chrome.navigate.mock.calls[0].arguments, [{ to: "/settings/models" }]);
  await openWorkspaceLink(resolveWorkspaceLink("/game/app?game=1#play", current));
  assert.deepEqual(navigate.mock.calls[0].arguments, ["/?game=1#play", undefined]);
  for (const link of ["javascript:alert(1)", "https://shell.example/api/game/games", "https://other.example/settings", "#local"]) {
    assert.equal(resolveWorkspaceLink(link, current), null);
  }
  await assert.rejects(openWorkspaceLink(new URL("https://other.example/settings")), /Invalid/);
});

test("mounted workspace bookmarks use the same Game destinations as the shell", async t => {
  const { route, navigate, chrome } = mounted(t);
  for (const [href, expected] of [
    ["/studios/game/app", "/"],
    ["/studios/game/app/explore", "/explore"],
    ["/studios/game/app/editor/demo", "/editor/demo"],
    ["/studios/game/app/editor/my%20game/?tag=a&tag=b#play", "/editor/my%20game/?tag=a&tag=b#play"],
    ["/game/app?id=old#play", "/?game=old#play"],
    ["/game/app/explore", "/explore"],
    ["/game/app/editor/demo", "/editor/demo"],
    ["/?page=game&id=old&tag=a&tag=b#play", "/?tag=a&tag=b&game=old#play"],
    ["/game/play/one?lang=ja#start", "/play/one?lang=ja#start"],
    ["/studios/game/play/one", "/play/one"],
  ]) {
    await openWorkspaceLink(resolveWorkspaceLink(href, route.current().href));
    assert.deepEqual(navigate.mock.calls.at(-1)?.arguments, [expected, undefined], href);
  }
  assert.equal(chrome.navigate.mock.callCount(), 0);
  for (const href of ["/studios/game/app/play/one", "/studios/game/text-to-video", "/studios/game/editor/%61"]) {
    await openWorkspaceLink(resolveWorkspaceLink(href, route.current().href));
    assert.deepEqual(chrome.navigate.mock.calls.at(-1)?.arguments, [{ to: href }], href);
  }
});

test("a custom basename recognizes only supported legacy app bookmarks", async t => {
  const { route, navigate, chrome } = mounted(t, "/custom/game");
  await openWorkspaceLink(resolveWorkspaceLink("/custom/game/app/explore?embed=1#list", route.current().href));
  assert.deepEqual(navigate.mock.calls[0].arguments, ["/explore#list", undefined]);
  for (const href of ["/custom/game/application", "/custom/game/app/play/one", "/game/application",
    "/game/app/editor/%20a", "/?page=game&scene=image-to-video"]) {
    await openWorkspaceLink(resolveWorkspaceLink(href, route.current().href));
    assert.deepEqual(chrome.navigate.mock.calls.at(-1)?.arguments, [{ to: href }], href);
  }
  assert.equal(navigate.mock.callCount(), 1);
});

test("a root mount leaves non-Game destinations to the shell and ignores API and file links", async t => {
  const { route, navigate, chrome } = mounted(t, "/");
  const current = route.current().href;
  for (const href of ["/settings/models", "/?page=settings", "/assets/a", "/motion/editor/a",
    "/studios/game/text-to-video", "/?page=game&scene=text-to-video"]) {
    await openWorkspaceLink(resolveWorkspaceLink(href, current));
    assert.deepEqual(chrome.navigate.mock.calls.at(-1)?.arguments, [{ to: href }], href);
  }
  assert.equal(navigate.mock.callCount(), 0);
  for (const href of [productApiPrefix("game") + "/games", "/unrelated", "/play/demo.png", "/app/editor/a%2Fb"]) {
    assert.equal(resolveWorkspaceLink(href, current), null, href);
  }
  for (const [href, expected] of [
    ["/?game=a", "/?game=a"], ["/play/demo", "/play/demo"], ["/app/editor/a", "/editor/a"],
    ["/game/app", "/"], ["/studios/game/app/explore", "/explore"], ["/?page=game&id=a", "/?game=a"],
  ]) {
    await openWorkspaceLink(resolveWorkspaceLink(href, current));
    assert.deepEqual(navigate.mock.calls.at(-1)?.arguments, [expected, undefined], href);
  }
});

test("a publication stays pinned only while viewing the same game", () => {
  const url = new URL("https://shell.example/custom/game?id=old&templatePublicationId=release&via=share#stage");
  assert.equal(gamePage(url).requestedGamePublicationId, "release");
  url.searchParams.set("chat", "conversation");
  assert.equal(gamePage(url).requestedGamePublicationId, undefined);
  url.searchParams.delete("chat");
  const same = new URL(updateGamePage(url, { game: "old" }), url);
  assert.equal(gamePage(same).requestedGamePublicationId, "release");
  for (const patch of [{ game: "other" }, { chat: "next" }, { game: null }, { chat: null }]) {
    const next = new URL(updateGamePage(url, patch), url);
    assert.equal(next.searchParams.has("templatePublicationId"), false);
    assert.equal(next.searchParams.get("via"), "share");
    assert.equal(next.hash, "#stage");
  }
  url.searchParams.delete("id");
  assert.equal(gamePage(url).requestedGamePublicationId, undefined);
});

test("best-effort URL replacement and hidden build notices handle asynchronous failures", async (t) => {
  const { document, navigate, notifyBuild } = mounted(t);
  Object.defineProperty(document, "hidden", { value: true });
  navigate.mock.mockImplementation(async () => { throw new Error("router disposed"); });
  notifyBuild.mock.mockImplementation(async () => { throw new DOMException("cancelled", "AbortError"); });
  replaceGameUrl("/studios/game?source=retry");
  notifyGameBuild("Ready", "", () => "c");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(navigate.mock.callCount(), 1);
  assert.equal(notifyBuild.mock.callCount(), 1);
  assert.throws(() => replaceGameUrl("/studios/game?bad=\\"), /Invalid/);
  assert.throws(() => replaceGameUrl("/studios/game/play/a%2Fb"), /Invalid/);
  assert.equal(navigate.mock.callCount(), 1);
});

test("relative paths accept encoded text and reject malformed or escaping segments", async (t) => {
  const { route, navigate } = mounted(t);
  for (const path of ["/play/%E6%B8%B8%E6%88%8F", "/editor/a%20b"]) await route.go(path);
  for (const path of ["/play/%", "/play/%2e", "/%2E./x", "/play/a%2Fb", "/play/a%5cb",
    "/play/%00", "/play/%7F", "/play/%252e", "/studios/%67ame/explore"]) {
    await assert.rejects(route.go(path), /Invalid/);
  }
  assert.equal(navigate.mock.callCount(), 2);
});

test("mounted chat links leave static files alone and normalize trailing slashes", async (t) => {
  const { route, navigate, chrome } = mounted(t, "/custom/game");
  const current = route.current().href;
  for (const path of ["/custom/game/image.png", "/custom/game/files/report.PDF?view=1", "/custom/game/foo%2Ejs"]) {
    assert.equal(resolveWorkspaceLink(path, current), null);
  }
  for (const path of ["/game/", "/game/app/", "/custom/game/"]) {
    await openWorkspaceLink(resolveWorkspaceLink(path + "?game=trial", current));
    assert.deepEqual(navigate.mock.calls.at(-1).arguments, ["/?game=trial", undefined]);
  }
  assert.equal(chrome.navigate.mock.callCount(), 0);
});

test("handoff subscription can retry and listeners added during dispatch wait for the next payload", (t) => {
  const { account } = mounted(t);
  account.subscribe.mock.mockImplementationOnce(() => { throw new Error("subscribe failed"); });
  assert.throws(() => consumeSuperAgentHandoff(), /subscribe failed/);
  const later = t.mock.fn();
  subscribeSuperAgentHandoff(() => subscribeSuperAgentHandoff(later));
  assert.equal(account.subscribe.mock.callCount(), 2);
  queueSuperAgentHandoff({ prompt: "first" });
  assert.equal(later.mock.callCount(), 0);
  queueSuperAgentHandoff({ prompt: "second" });
  assert.equal(later.mock.callCount(), 1);
});

test("child routes resolve only explicit Game objects and reject unmatched segments", () => {
  const url = new URL("https://shell.example/custom/game?game=wrong&templatePublicationId=locked&chat=other");
  for (const path of ["/editor/owned", "/play/owned/"]) {
    assert.ok(knownPage(path));
    const page = gamePage(url, path);
    assert.equal(page.chatId, null);
    assert.equal(page.requestedGameId, "owned");
    assert.equal(page.requestedGamePublicationId, "locked");
  }
  assert.equal(gamePage(url, "/explore").browseGameTemplates, true);
  for (const path of ["/editor", "/editor/..", "/Editor/a", "/play/a%2Fb", "/shorts", "/arcade/level", "/application"]) {
    assert.equal(knownPage(path), false, path);
  }
});

test("closing a child route cannot reactivate a shadowed chat or directory view", () => {
  const url = new URL("https://shell.example/custom/game/play/owned?chat=other&view=news&game=old&id=stale&templatePublicationId=locked&via=share#stage");
  assert.equal(updateGamePage(url, { game: null }, "/play/owned"), "/?via=share#stage");
  assert.equal(updateGamePage(url, { game: "next" }, "/play/owned"), "/?via=share&game=next#stage");
  assert.equal(updateGamePage(url, { chat: "new" }, "/play/owned"), "/?via=share&chat=new#stage");
  assert.equal(updateGamePage(url, { game: null }), "/?chat=other&view=news&via=share#stage");
});

test("a root basename keeps the leading slash for home, child links and sign-in returns", async t => {
  const { route, navigate, document } = mounted(t, "/");
  await route.go("/");
  assert.deepEqual(navigate.mock.calls.at(-1).arguments, ["/", undefined]);
  replaceGameUrl("/play/demo?source=card#stage");
  assert.deepEqual(navigate.mock.calls.at(-1).arguments, ["/play/demo?source=card#stage", { replace: true }]);
  await openWorkspaceLink(resolveWorkspaceLink("/editor/a", route.current().href));
  assert.deepEqual(navigate.mock.calls.at(-1).arguments, ["/editor/a", undefined]);
  document.defaultView.history.replaceState(null, "", "/play/demo?game=a#return");
  assert.equal(currentReturnToPath(), "/play/demo?game=a#return");
});

test("Game object routes decode a single valid segment exactly once", () => {
  const url = new URL("https://shell.example/custom/game?game=wrong&templatePublicationId=locked");
  for (const [path, id] of [
    ["/play/%E6%B8%B8%E6%88%8F", "游戏"],
    ["/editor/a%20b", "a b"],
    ["/editor/cafe%CC%81/", "cafe\u0301"],
  ]) {
    assert.equal(knownPage(path), true, path);
    assert.equal(gamePage(url, path).requestedGameId, id);
    assert.equal(gamePage(url, path).requestedGamePublicationId, "locked");
  }
  for (const segment of [
    "a%2Fb", "a%5Cb", "a/b", ".", "%2e%2e", "image.png", "a%2Ejs", "a%2520b", "%25E6%25B8%25B8",
    "a%00b", "a%09b", "a%0Ab", "a%7Fb", "%20a", "a%20", "%20", "%", "%E6%B8", "%FF",
  ]) {
    const path = "/play/" + segment;
    assert.equal(knownPage(path), false, path);
    assert.equal(gamePage(url, path).requestedGameId, null, path);
  }
});

test("legacy Game bookmarks resolve to the production Studio destinations", () => {
  assert.deepEqual(legacyGameRedirect("/play/community-little-prince"), { route: "/?game=community-little-prince" });
  assert.deepEqual(legacyGameRedirect("/play/a%20b/", "?via=share&game=old", "#stage"), { route: "/?via=share&game=a+b#stage" });
  assert.deepEqual(legacyGameRedirect("/editor/community-little-prince"), { route: "/?game=community-little-prince" });
  assert.deepEqual(legacyGameRedirect("/editor/a%20b", "?project=x&game=old&id=stale&via=share"), { route: "/?project=x&via=share&game=a+b" });
  assert.deepEqual(legacyGameRedirect("/explore"), { shell: "/explore" });
  assert.deepEqual(legacyGameRedirect("/explore/", "?tag=a", "#list"), { shell: "/explore?tag=a#list" });
  for (const path of ["/", "/?game=a", "/editor", "/play/a/b", "/explore/more", "/unknown"]) {
    assert.equal(legacyGameRedirect(path), null, path);
  }
});
