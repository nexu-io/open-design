import { afterEach, describe, expect, it, vi } from "vitest";
import { CloudJob, receiptMatches } from "../../src/migration-demo/cloud.js";
import { hash, type Consent } from "../../src/migration-demo/fixture.js";

const projects = [{ sourceProjectId: "poster", title: "Launch poster", archiveSha256: "a".repeat(64), bytes: 123 }];
const consent: Consent = { jobId: "54422525-6bf7-4254-aa66-bdf2e64269ba", projects, manifestHash: hash("sha256", JSON.stringify(projects)) };

afterEach(() => vi.unstubAllGlobals());

describe("isolated migration cloud contract", () => {
  it("begins with only a challenge and binds subsequent requests to the same verifier", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ state: "pending" }))
      .mockResolvedValueOnce(Response.json({ state: "authorized", userId: "u", workspaceId: "w", projects: [{ sourceProjectId: "poster", title: "Launch poster", state: "pending" }] }));
    vi.stubGlobal("fetch", fetch);
    const job = new CloudJob(consent, "test-installation");
    await job.begin();
    await job.authorized();
    const begin = JSON.parse(fetch.mock.calls[0]![1].body);
    const status = JSON.parse(fetch.mock.calls[1]![1].body);
    expect(begin).toEqual({
      jobId: consent.jobId, sourceInstallation: "test-installation",
      pairingChallenge: hash("sha256", status.verifier),
      manifestHash: consent.manifestHash, projects,
    });
    expect(fetch.mock.calls.every(call => String(call[0]).startsWith("http://127.0.0.1:4173/"))).toBe(true);
    expect(begin).not.toHaveProperty("verifier");
    expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
  });

  it("rejects account changes and additional, missing or duplicate projects", () => {
    const job = new CloudJob(consent, "test");
    const valid = { state: "authorized", userId: "u", workspaceId: "w", projects: [{ sourceProjectId: "poster", title: "Launch poster", state: "pending" }] };
    expect(() => job.checkScope(valid)).not.toThrow();
    expect(() => job.checkScope({ ...valid, userId: "other" }, valid)).toThrow("account mismatch");
    for (const bad of [[], [...valid.projects, ...valid.projects], [{ ...valid.projects[0]!, sourceProjectId: "story" }]]) {
      expect(() => job.checkScope({ ...valid, projects: bad })).toThrow("scope mismatch");
    }
  });

  it("supports upgrade-only finalization with no import scope", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ state: "ready", userId: "u", workspaceId: "w", projects: [] }));
    vi.stubGlobal("fetch", fetch);
    const empty: Consent = { ...consent, projects: [], manifestHash: hash("sha256", "[]") };
    const job = new CloudJob(empty, "test");
    await expect(job.finalize({ state: "authorized", userId: "u", workspaceId: "w", projects: [] })).resolves.toEqual({
      jobId: consent.jobId, state: "ready", userId: "u", workspaceId: "w", projects: [],
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects mismatched readiness receipt even if the process launches", () => {
    const expected = { jobId: consent.jobId, state: "ready" as const, userId: "u", workspaceId: "w", projects: [{ sourceProjectId: "poster", projectId: "cloud-poster" }] };
    expect(receiptMatches(expected, expected)).toBe(true);
    expect(receiptMatches({ ...expected, workspaceId: "other" }, expected)).toBe(false);
    expect(receiptMatches({ ...expected, projects: [] }, expected)).toBe(false);
    expect(receiptMatches({ ...expected, projects: [{ sourceProjectId: "poster", projectId: "other" }] }, expected)).toBe(false);
  });

  it("reports a classified stay-on-old outcome without exposing arbitrary error bodies", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      details: { outcome: "stay_on_old", reason: "INVALID_MEDIA" }, error: "ignored body",
    }, { status: 409 })));
    await expect(new CloudJob(consent, "test").finalize({
      state: "authorized", userId: "u", workspaceId: "w", projects: [],
    })).rejects.toThrow("Keep using the old client: INVALID_MEDIA");
  });

  it("does not propagate response bodies with potential credentials", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("untrusted response text", { status: 403 })));
    await expect(new CloudJob(consent, "test").begin()).rejects.toThrow("Local migration service request failed (403)");
  });
});
