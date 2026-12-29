import assert from "node:assert/strict";
import { test } from "node:test";
import { mountedGameTarget } from "../../../../../shared/spa-routes.ts";
import { gamePage, legacyGameRedirect } from "./routes.ts";
import { prepareGameEntry } from "./entry.ts";

const home = "/studios/game";
function enter(path, basePath = home) {
  const location = new URL(path, "https://shell.example");
  const state = { key: "initial" };
  const history = {
    state,
    replaceState(next, _, href) {
      assert.equal(next, state);
      location.href = href;
    },
  };
  const entry = prepareGameEntry({ location, history }, basePath);
  return { ...entry, path: location.pathname + location.search + location.hash };
}

for (const selector of ["scene=text-to-video", "templates=1", "template=abc", "chat=other"]) {
  test("refresh keeps the editor bookmark on the requested game despite " + selector, () => {
    const { route } = legacyGameRedirect("/editor/p1", "?" + selector + "&game=old&templatePublicationId=release&tag=a&tag=b", "#clip");
    const url = new URL(home + route, "https://shell.example");
    const page = gamePage(url);
    assert.equal(page.requestedGameId, "p1");
    assert.equal(page.requestedGamePublicationId, "release");
    assert.equal(page.isGameStudioRoute, true);
    for (const basePath of [home, "/studio/game"]) {
      assert.deepEqual(enter(basePath + route, basePath), {
        billingReturn: false, path: basePath + "/?templatePublicationId=release&tag=a&tag=b&game=p1#clip",
      });
    }
  });
}

for (const scene of ["text-to-video", "image-to-video"]) {
  test("hand off " + scene + " once, including legacy app bookmarks", () => {
    const search = "?tag=a&scene=" + scene + "&tag=b#clip";
    const expected = home + "/" + scene + "?tag=a&tag=b#clip";
    const legacy = mountedGameTarget(new URL("https://shell.example" + home + "/app" + search));
    for (const path of [home + search, home + "/" + search, legacy.href]) {
      assert.equal(enter(path).redirect, expected);
    }
    assert.equal(enter(expected).redirect, undefined);
    assert.equal(enter(home + "/" + scene + search).redirect, undefined);
  });
}

test("ignore unknown scenes and selectors on children", () => {
  for (const path of ["?scene=unknown", "/explore?scene=text-to-video", "/play/g?templates=1"]) {
    assert.deepEqual(enter(home + path), { billingReturn: false, path: home + path });
  }
});

test("hand off global templates with attribution and fragment", () => {
  const target = enter(home + "?templates=1&tag=a&tag=b#grid").redirect;
  assert.equal(target, "/templates?tag=a&tag=b#grid");
  assert.equal(enter(target).redirect, undefined);
});

test("consume billing returns once on every mounted route", () => {
  for (const suffix of ["", "?game=g", "?view=templates", "/explore", "/editor/g", "/play/g"]) {
    const path = home + suffix + (suffix.includes("?") ? "&" : "?") + "from=x";
    assert.deepEqual(enter(path + "&billingReturn=1#top"), { billingReturn: true, path: path + "#top" });
    assert.equal(enter(path).billingReturn, false);
    assert.equal(enter(path + "&billingReturn=0").path, path + "&billingReturn=0");
  }
});

test("normalize legacy root ids with the Studio bookmark precedence", () => {
  for (const query of ["id=g", "page=game&id=g", "id=old&game=g"]) {
    assert.equal(enter(home + "?" + query + "&ref=a%20b#top").path, home + "?ref=a%20b&game=g#top");
  }
});
