import assert from "node:assert/strict";
import test from "node:test";
import {
  BYOK_MEDIA_PROVIDER_IDS,
  ByokMediaProviderSaveInputSchema,
  ByokTextProviderSaveInputSchema,
  LocalAgentBootstrapSnapshotSchema,
  NormalizedAgentEventSchema,
  VIEW_ROLES,
} from "@open-design/bridge-contract";

test("bridge-contract exposes all 14 legacy multimodal BYOK providers and workbench view role", () => {
  assert.equal(BYOK_MEDIA_PROVIDER_IDS.length, 14);
  for (const expected of [
    "openai",
    "volcengine",
    "grok",
    "nanobanana",
    "imagerouter",
    "openrouter",
    "custom-image",
    "fal",
    "leonardo",
    "minimax",
    "elevenlabs",
    "fishaudio",
    "senseaudio",
    "aihubmix",
  ]) {
    assert.ok(BYOK_MEDIA_PROVIDER_IDS.includes(expected as (typeof BYOK_MEDIA_PROVIDER_IDS)[number]));
  }
  assert.ok(VIEW_ROLES.includes("local-agent-workbench"));
});

test("local-agent Zod schemas enforce strict payloads", () => {
  const validText = ByokTextProviderSaveInputSchema.parse({
    id: "anthropic",
    label: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-5",
    apiKey: "sk-ant-test",
  });
  assert.equal(validText.protocol, "anthropic");

  assert.throws(() =>
    ByokTextProviderSaveInputSchema.parse({
      id: "anthropic",
      label: "Anthropic",
      protocol: "anthropic",
      baseUrl: "https://api.anthropic.com",
      defaultModel: "claude-sonnet-4-5",
      unexpectedField: true,
    }),
  );

  const validMedia = ByokMediaProviderSaveInputSchema.parse({
    providerId: "volcengine",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    defaultModel: "doubao-seedream-3-0-t2i-250415",
  });
  assert.equal(validMedia.providerId, "volcengine");

  const event = NormalizedAgentEventSchema.parse({
    type: "tool.completed",
    sessionId: "s1",
    turnId: "t1",
    messageId: "m1",
    callId: "c1",
    ok: true,
    route: "byok-media",
    providerId: "volcengine",
  });
  assert.equal(event.type, "tool.completed");

  const bootstrap = LocalAgentBootstrapSnapshotSchema.parse({
    mode: "local",
    accountId: "acc_1",
    providers: [],
    textProviders: [],
    mediaProviders: [],
    mediaRoutingMode: "byok-first",
    defaultMediaProviders: { image: "volcengine", video: null, audio: null },
    cloudMcp: {
      connected: false,
      endpoint: "https://apps.open-design.ai/mcp",
      accountId: "acc_1",
      workspaceId: null,
      expiresAtMs: null,
      scope: null,
      toolCount: null,
      lastError: null,
    },
    sessions: [],
    legacyScan: {
      foundLegacyDir: false,
      legacyDirLabel: null,
      mediaEntries: [],
      textHints: [],
      preferredLegacyAgentId: null,
      localStorageNote: "isolated",
      dismissed: false,
    },
  });
  assert.equal(bootstrap.mode, "local");
});
