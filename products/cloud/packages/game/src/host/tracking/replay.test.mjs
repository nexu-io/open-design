import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { hostOk, validateManifest } from "@opendesignai/contracts";
import { build } from "vite";
import { deterministicV2EventId } from "../../../../../tracking/v2/contract.ts";
import manifest from "../../../open-design.json" with { type: "json" };
import { bindGameHost } from "../binding.ts";
import { createGameTracking, gameTrackingConfig } from "./index.ts";
import { send } from "./reporting.ts";
import * as v2 from "./trackingV2.ts";

function mount(t, { basePath = "/fixture/game", ...options } = {}, api = { bindGameHost, createGameTracking }) {
  const controller = new AbortController();
  const { signal } = controller;
  const calls = [];
  const bridge = {
    accepted: true,
    async invoke(capability, method, params) {
      calls.push({ capability, method, ...params });
      return hostOk(method === "track" ? { accepted: this.accepted } : null);
    },
  };
  const tracking = api.createGameTracking({ bridge }, signal, options);
  const account = { owner: () => "player" };
  const route = { current: () => new URL("https://example.test" + basePath + "?od_ref_share=link-1") };
  api.bindGameHost({ signal, tracking, account, route, basePath });
  const close = () => controller.abort();
  t.after(close);
  return { bridge, calls, close, tracking, account, route };
}

for (const basePath of ["/", "/fixture/game"]) {
  test(`tracking follows the Game router under ${basePath}`, t => {
    const { route, calls } = mount(t, { basePath });
    const prefix = basePath === "/" ? "" : basePath;
    for (const [path, page, scene] of [
      ["/explore", "studio", "templates"],
      ["/explore/?chat=ignored&view=news", "studio", "templates"],
      ["/editor/draft?chat=ignored", "work_detail", "game"],
      ["/play/demo/", "work_detail", "game"],
      ["/?view=news", "studio", "community"],
      ["/?id=demo", "work_detail", "game"],
      ["/?chat=thread&game=demo", "chat", "game"],
    ]) {
      route.current = () => new URL("https://example.test" + prefix + path);
      assert.deepEqual(v2.getV2ActivePageContext(), { page, scene, studio: "game", workType: "game" }, path);
      assert.equal(v2.trackV2ElementClicked({ page, area: "header", element: "feedback" }), "queued");
      assert.equal(calls.at(-1).properties.scene, scene, path);
    }
    if (prefix) {
      route.current = () => new URL("https://example.test" + prefix + "-other/explore");
      assert.equal(v2.getV2ActivePageContext(), null);
    }
  });
}

test("mounted Game producers send one bridge event per funnel step", async t => {
  const root = resolve(import.meta.dirname, "../../..");
  const dir = mkdtempSync(join(root, ".game-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, "entry.mjs");
  const attribution = join(dir, "attribution.mjs");
  writeFileSync(attribution, "export function rememberActiveTemplateAttribution() {}");
  writeFileSync(entry, `
    export { bindGameHost } from "../src/host/binding.ts";
    export { createGameTracking } from "../src/host/tracking/index.ts";
    export * from "../../../studio/src/motion/game/gameTracking.ts";
    export const load = () => import("../../../studio/src/super-agent/gamePublish/gamePublishTracking.ts");
  `);
  const result = await build({
    configFile: join(root, "vite.config.ts"), logLevel: "silent",
    resolve: { alias: [{ find: /^\.\.\/entitlementAttribution$/, replacement: attribution }] },
    build: { lib: { entry }, outDir: dir, emptyOutDir: false, write: true },
  });
  const chunks = [result].flat().flatMap(build => build.output).filter(file => file.type === "chunk");
  assert.ok(chunks.some(file => file.isDynamicEntry));
  for (const file of chunks) {
    assert.doesNotMatch(file.code, /\/motion-api\/tracking|\blocalStorage\b|\bsessionStorage\b|document\.cookie/);
  }
  const api = await import(pathToFileURL(join(dir, chunks.find(file => file.isEntry).fileName)));
  const { calls, close, tracking, bridge } = mount(t, undefined, api);
  const { reportGamePublishClick } = await api.load();
  const game = { id: "demo", source: "template", status: "ready", title: "private title", playUrl: "https://example.test" };
  const once = (event, report) => {
    const start = calls.length;
    report();
    assert.deepEqual(calls.slice(start).map(call => call.event), [event]);
    const { capability, method, properties } = calls[start];
    assert.equal(capability, "tracking@1");
    assert.equal(method, "track");
    assert.ok(!("product" in properties));
    if (event.startsWith("element_")) {
      assert.equal(properties.studio, "game");
      assert.equal(properties.work_type, "game");
    } else assert.equal(properties.studio_id, "game");
    return properties;
  };
  const publish = once("element_clicked", () => reportGamePublishClick("choose_platform", "itch"));
  assert.equal(publish.area, "game_publish");
  assert.equal(publish.option_value, "itch");
  const play = once("element_clicked", () => api.reportGameClick("game_leaderboard", "play_game", game));
  assert.equal(play.element, "play");
  assert.equal(play.area, "game_leaderboard");
  once("element_viewed", () => api.reportGameRemixShown(game.id));
  for (const area of ["game_market", "game_detail"]) {
    const click = once("ui_click", () => api.reportGameClick(area, "remix_game", game));
    assert.equal(click.area, area);
    assert.equal(click.product_surface, "opengame");
  }
  once("ui_click", () => api.reportGameClick("game_market", "open_game", game));
  once("ui_click", () => api.reportGameClick("game_market", "search_focus"));
  once("surface_view", () => api.reportGameDetailShown(game));
  once("surface_view", () => api.reportGameCollectionBannerView("games"));
  const failure = once("game_create_result", () => api.reportGameCreate("brief", { error: "rejected" }, {}));
  assert.equal(failure.outcome, "failure");
  const remix = once("game_create_result", () => api.reportGameCreate("remix", { game, handoff: "super_agent" }, { source: game }));
  assert.equal(remix.source_game_id, "demo");
  assert.notEqual(remix.create_attempt_id, failure.create_attempt_id);
  const action = () => api.reportGameAction("play", "success", game);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(once("game_action_result", action), {
      action: "play", outcome: "success", game_id: "demo", game_source: "template",
      studio_id: "game", product_surface: "opengame",
    });
  }
  once("game_action_result", () => api.reportGameAction("copy_instruction", "failure", game));
  for (const action of ["level_clear", "remix_ready"]) {
    const report = target => once("game_action_result", () =>
      api.reportGameRemixResult(action, target, action === "remix_ready" ? 10 : undefined));
    const card = report(game);
    assert.equal(card.game_id, game.id);
    assert.equal(card.game_source, game.source);
    const byId = report("demo-42");
    assert.equal(byId.action, action);
    assert.equal(byId.game_id, "demo-42");
    assert.equal(byId.duration_ms, action === "remix_ready" ? 10 : undefined);
    assert.ok(!("game_source" in byId));
    assert.ok(!("game_id" in report("https://example.test/private")));
  }
  once("game_action_result", () => api.reportGamePreviewRefresh("preview_manual_refresh", game));
  const id = crypto.randomUUID();
  const search = () => api.reportGameSearch(id, "test https://example.test", 5, "action");
  bridge.accepted = false;
  once("game_search_result", search);
  const refused = calls.length;
  await setImmediate();
  assert.equal(calls.length, refused);
  bridge.accepted = true;
  assert.equal(once("game_search_result", search).search_keyword, "test [url]");
  search();
  await setImmediate();
  search();
  assert.equal(calls.length, refused + 1);
  assert.doesNotMatch(JSON.stringify(calls), /private title|example\.test/);
  assert.equal(await tracking.flush(), "accepted");
  const count = calls.length;
  close();
  reportGamePublishClick("choose_platform", "itch");
  search();
  assert.equal(await tracking.flush(), "disabled");
  assert.equal(calls.length, count);
});

test("validate the Game product and legacy allowlist without accepting arbitrary payload fields", t => {
  assert.equal(gameTrackingConfig.product, "opengame");
  const od = { ...manifest.od, tracking: gameTrackingConfig, capabilities: [...new Set([...manifest.od.capabilities, "tracking@1"])] };
  assert.deepEqual(validateManifest({ ...manifest, od }), []);
  const { calls } = mount(t);
  const props = { page_name: "creative_studio", area: "game_market", element: "open_game" };
  send("ui_click", { ...props, prompt: "private" });
  send("unregistered", props);
  send("ui_click", props);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].properties.studio_id, "game");
  assert.equal(calls[0].properties.area, "game_market");
  assert.equal(v2.trackV2ElementClicked({ page: "studio", area: "game_gallery", element: "open" }), "disabled");
});

test("composer visit scope follows Game consent, account and mount without emitting events", t => {
  const attribution = { enabled: true };
  const { account, calls, close } = mount(t, { readAttribution: () => attribution });
  assert.equal(v2.isTrackingV2Active(), true);
  const first = v2.getV2VisitId();
  assert.ok(first);
  assert.equal(v2.getV2VisitId(), first);
  account.owner = () => "another-player";
  const second = v2.getV2VisitId();
  assert.ok(second);
  assert.notEqual(second, first);
  attribution.enabled = false;
  assert.equal(v2.isTrackingV2Active(), false);
  assert.equal(v2.getV2VisitId(), undefined);
  attribution.enabled = true;
  assert.notEqual(v2.getV2VisitId(), second);
  close();
  assert.equal(v2.isTrackingV2Active(), false);
  assert.equal(v2.getV2VisitId(), undefined);
  assert.deepEqual(calls, []);
});

test("share attribution requires current consent and falls back from query to last and first touch", t => {
  const attribution = { enabled: true, lastTouch: { ref_share_id: "last" }, firstTouch: { ref_share_id: "first" } };
  const { route, close } = mount(t, { readAttribution: () => attribution });
  assert.deepEqual(v2.readV2ShareReferral(), { refShareId: "link-1" });
  attribution.enabled = false;
  assert.deepEqual(v2.readV2ShareReferral(), {});
  attribution.enabled = true;
  route.current = () => new URL("https://example.test/fixture/game");
  assert.deepEqual(v2.readV2ShareReferral(), { refShareId: "last" });
  attribution.lastTouch.ref_share_id = "https://example.test";
  assert.deepEqual(v2.readV2ShareReferral(), { refShareId: "first" });
  close();
  assert.deepEqual(v2.readV2ShareReferral(), {});
  const unavailable = mount(t, { available: false, readAttribution: () => attribution });
  assert.deepEqual(v2.readV2ShareReferral(), {});
  unavailable.close();
  mount(t, { readAttribution: () => { throw new Error("unavailable"); } });
  assert.deepEqual(v2.readV2ShareReferral(), {});
});

test("a failed bridge cannot interrupt legacy reporting or leak an unhandled rejection", async t => {
  const { bridge } = mount(t);
  for (const invoke of [
    () => { throw new Error("offline"); },
    () => Promise.reject(new Error("busy")),
    () => Promise.resolve(hostOk(null)),
  ]) {
    bridge.invoke = invoke;
    assert.doesNotThrow(() => send("ui_click", { page_name: "creative_studio", area: "game_market", element: "open_game" }));
    await setImmediate();
  }
});

test("settled search and load events retain the Studio event ID across mounts", t => {
  for (let i = 0; i < 2; i++) {
    const { calls, close } = mount(t);
    v2.trackV2SearchFinished({ search_id: "search1", search_scope: "template", query_text: "test", duration_ms: 1, result_count: 0 });
    v2.trackV2WorkLoadFinished({ load_id: "load1", work_id: "w1", load_scene: "gallery", outcome: "success", duration_ms: 1, is_owner_view: false });
    assert.equal(calls[0].properties.event_id, deterministicV2EventId("search_finished", "search1"));
    assert.equal(calls[1].properties.event_id, deterministicV2EventId("work_load_finished", "load1"));
    close();
  }
});

test("deduplicate by visit and account, discard unsafe fields and release impressions on opt-out", async t => {
  const { bridge, calls, tracking, account } = mount(t);
  const view = { page: "studio", area: "game_remix", element: "remix_panel", work_id: "https://example.test", title: "private" };
  assert.deepEqual(v2.readV2ShareReferral(), {});
  assert.equal(v2.getV2ActivePageContext().studio, "game");
  assert.equal(v2.trackV2ElementViewed(view), "queued");
  assert.equal(v2.trackV2ElementViewed(view), "duplicate");
  assert.ok(!("work_id" in calls[0].properties || "title" in calls[0].properties));
  account.owner = () => "another";
  bridge.accepted = false;
  assert.equal(v2.trackV2ElementViewed(view), "queued");
  assert.equal(await tracking.track("element_viewed", {}), "disabled");
  await setImmediate();
  bridge.accepted = true;
  assert.equal(v2.trackV2ElementViewed(view), "queued");
  const search = { search_id: "s1", search_scope: "template", query_text: "hello https://example.test", result_count: -1, duration_ms: 1.9 };
  assert.equal(v2.trackV2SearchFinished(search), "queued");
  assert.equal(v2.trackV2SearchFinished(search), "duplicate");
  assert.equal(calls.at(-1).properties.query_text, "hello [url]");
  assert.equal(calls.at(-1).properties.result_count, 0);
  assert.equal(v2.trackV2SearchFinished({ ...search, search_scope: "work", search_id: "palette" }), "queued");
  const load = { load_id: "l1", work_id: "w1", load_scene: "gallery", outcome: "success", duration_ms: 42 };
  assert.equal(v2.trackV2WorkLoadFinished(load), "invalid");
  assert.equal(v2.trackV2WorkLoadFinished({ ...load, is_owner_view: false }), "queued");
  assert.equal(v2.trackV2WorkLoadFinished({ ...load, is_owner_view: false }), "duplicate");
});

test("missing tracking disables both schemas and referral attribution", async t => {
  const { calls, tracking } = mount(t, { available: false, readAttribution: () => ({ enabled: true }) });
  send("studio_notice_shown", { notice: "host_app_handoff" });
  assert.equal(v2.trackV2ElementClicked({ page: "studio", area: "game_gallery", element: "play" }), "disabled");
  assert.equal(await tracking.flush(), "disabled");
  assert.deepEqual(v2.readV2ShareReferral(), {});
  assert.deepEqual(calls, []);
});

test("deduplicate admitted result IDs per account without replaying refused reports", async t => {
  const { calls, bridge, account } = mount(t);
  const create = { page_name: "creative_studio", create_attempt_id: crypto.randomUUID(), create_route: "brief", outcome: "success" };
  const publish = { publish_target: "game", publish_attempt_id: crypto.randomUUID(), action: "publish", outcome: "success" };
  function report() {
    send("game_create_result", create);
    send("web_publish_result", publish);
  }
  bridge.accepted = false;
  report();
  report();
  await setImmediate();
  bridge.accepted = true;
  await setImmediate();
  assert.equal(calls.length, 2);
  report();
  await setImmediate();
  report();
  assert.equal(calls.length, 4);
  account.owner = () => null;
  report();
  assert.equal(calls.length, 6);
  send("studio_notice_shown", { notice: "host_app_handoff" });
  send("entitlement_refresh_result", { page_name: "creative_studio", outcome: "success", plan_changed: false });
  send("upgrade_resume_open", { hook_id: "studio_free_gate", destination: "plans_dialog", resume_reason: "agent_card_sign_in" });
  assert.deepEqual(calls.slice(4).map(call => call.event), [
    "game_create_result", "web_publish_result", "studio_notice_shown", "entitlement_refresh_result", "upgrade_resume_open",
  ]);
  assert.deepEqual(calls.at(-2).properties, { studio_id: "game", outcome: "success" });
});

test("guest modal legacy exposures and actions reach the shell with entry attribution", t => {
  const { calls } = mount(t);
  const fields = { page_name: "studio", area: "entitlement_modal", hook_id: "community_signin",
    gate_reason: "guest_signin", entry_id: crypto.randomUUID() };
  send("surface_view", { ...fields, element: "modal" });
  send("ui_click", { ...fields, element: "sign_in" });
  send("ui_click", { ...fields, element: "close_detail" });
  send("surface_view", { ...fields, element: "modal", entry_id: crypto.randomUUID() });
  assert.deepEqual(calls.map(call => call.properties.element), ["modal", "sign_in", "close_detail", "modal"]);
  assert.equal(calls[0].properties.entry_id, fields.entry_id);
  assert.equal(calls[1].properties.hook_id, fields.hook_id);
});
