import { cloud } from "./cloud.js";
// Studio's hosted billing builders use these exact destinations. Never forward
// the raw URL, a nested return URL, a session binding or a one-time ticket.
const pricing = /^\/(?:(?:zh|ja|ko|de|fr|ru|es|pt-br|it|tr)\/)?pricing\/?$/;
const consoleTarget = /^\/(?:dashboard|cloud\/dashboard|plans)\/?$/;
const identity = /^[A-Za-z0-9_-]{1,128}$/;
const selections = {
  billing: /^(plan|recharge)$/,
  plan: /^(go|plus|pro|max|ultra)$/,
  plan_id: /^(go|plus|pro|max|ultra)$/,
  interval: /^(monthly|yearly)$/,
  billing_interval: /^(monthly|yearly)$/,
  billing_cycle: /^(monthly|yearly)$/,
};

export function paymentUrl(raw: string): string | undefined {
  if (cloud !== "production") return;
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.origin !== "https://open-design.ai" ||
      url.username || url.password) return;
  const handoff = /^\/studio\/auth\/upgrade-handoff\/?$/.test(url.pathname);
  if (!handoff && !pricing.test(url.pathname)) return;
  const clean = new URL(url.pathname, url.origin);
  const input = url.searchParams;
  const output = clean.searchParams;
  if (input.has("expectedExternalWorkspaceId") && input.has("expectedWorkspaceId")) return;
  if (!handoff && (input.has("expectedSession") || input.has("requireAuth"))) return;
  for (const [key, pattern] of Object.entries(selections)) {
    const [value, duplicate] = input.getAll(key);
    if (value === undefined) continue;
    if (duplicate !== undefined || !pattern.test(value)) {
      // Recommendations are optional. Never change the requested billing mode.
      if (key === "billing") return;
      continue;
    }
    output.set(key, value);
  }
  // Invalid or ambiguous expectations must never silently become unbound.
  for (const key of ["expectedAppUserId", "expectedExternalWorkspaceId", "expectedWorkspaceId"]) {
    const [value, duplicate] = input.getAll(key);
    if (value === undefined) continue;
    if (!handoff || duplicate !== undefined || !identity.test(value)) return;
    output.set(key, value);
  }
  const [path, duplicate] = input.getAll("targetPath");
  if (path !== undefined) {
    if (!handoff || duplicate !== undefined || (!pricing.test(path) && !consoleTarget.test(path))) return;
    output.set("targetPath", path);
  }
  // expectedSession only authenticates a retry in the original cookie jar.
  // Preserve the requirement to sign in without transferring that binding.
  const auth = input.getAll("requireAuth");
  if (auth.length > 1 || (auth.length === 1 && auth[0] !== "1")) return;
  if (handoff && (input.has("expectedSession") || auth.length === 1)) {
    output.set("requireAuth", "1");
  }
  return clean.href;
}
