import assert from "node:assert/strict";
import { it } from "node:test";
import { paymentUrl } from "../dist/payment.js";

const root = "https://open-design.ai";
const handoff = root + "/studio/auth/upgrade-handoff";

it("keeps hosted plans, recharge, campaign and workspace selections without session material", () => {
  for (const path of ["/dashboard", "/cloud/dashboard", "/plans", "/pricing",
    ...["zh", "ja", "ko", "de", "fr", "ru", "es", "pt-br", "it", "tr"].map(tag => "/" + tag + "/pricing")]) {
    if (path.endsWith("/pricing")) {
      assert.equal(paymentUrl(root + path + "/?plan=plus&ticket=private"), root + path + "/?plan=plus");
    }
    const expected = new URLSearchParams({
      targetPath: path, billing: "plan", plan: "plus", plan_id: "plus", billing_cycle: "yearly",
      billing_interval: "yearly", interval: "yearly", expectedAppUserId: "usr_app_42",
      expectedExternalWorkspaceId: "ws-2", requireAuth: "1",
    });
    const raw = handoff + "/?" + expected + "&expectedSession=private&code=private&ticket=private&token=private" +
      "&returnTo=https://example.org&studioReturnPage=%2F%3Fcode%3Dprivate&checkout=auto#private";
    const result = new URL(paymentUrl(raw)!);
    assert.equal(result.origin + result.pathname, handoff + "/");
    assert.equal(result.hash, "");
    assert.deepEqual(Object.fromEntries(result.searchParams), Object.fromEntries(expected));
  }
  assert.equal(paymentUrl(handoff + "?expectedSession=private"), handoff + "?requireAuth=1");
  assert.equal(paymentUrl(handoff + "?billing=recharge"), handoff + "?billing=recharge");
  assert.equal(paymentUrl(root + "/pricing?plan=pro&interval=monthly&ticket=private"), root + "/pricing?plan=pro&interval=monthly");
});

it("rejects lookalikes, ambiguous account expectations and nested destinations", () => {
  for (const raw of ["http://open-design.ai/pricing", "https://open-design.ai.invalid/pricing",
    "https://open-design.ai:444/pricing", "https://apps.open-design.ai/pricing", "https://user:pass@open-design.ai/pricing",
    "file:///pricing", "not a URL", ...["/pricing/details", "/xx/pricing/", "/zh/pricing/buy", "/studio/pricing", "/dashboard", "/studio/auth/login",
      "/studio/auth/upgrade-handoff/x", "/studio/auth/upgrade-handoff%2F", "/studio/auth/upgrade-handoff-old"].map(p => root + p),
    ...["requireAuth=0", "requireAuth=", "requireAuth=true", "requireAuth=1&requireAuth=1",
      "requireAuth=1&requireAuth=0", "requireAuth=0&expectedSession=private", "targetPath=//example.org", "targetPath=/dashboard%3Fticket%3Dx", "targetPath=/pricing/buy",
      "expectedAppUserId=A&expectedAppUserId=B", "expectedExternalWorkspaceId=A&expectedWorkspaceId=B", "expectedExternalWorkspaceId=", "expectedAppUserId=bad%26id",
      "billing=anything", "billing=plan&billing=recharge"].map(q => handoff + "?" + q)]) {
    assert.equal(paymentUrl(raw), undefined);
  }
});


it("accepts Go and drops only invalid recommendations while keeping billing expectations", () => {
  const base = handoff + "?billing=plan";
  const guard = "&expectedAppUserId=A&requireAuth=1";
  assert.equal(paymentUrl(base + "&plan=go&plan_id=go" + guard), base + "&plan=go&plan_id=go" + guard);
  for (const key of ["plan", "plan_id", "interval", "billing_interval", "billing_cycle"]) {
    assert.equal(paymentUrl(base + "&" + key + "=unknown" + guard), base + guard);
  }
});
