import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  claimPackagedDownloadAttribution,
  discoverPackagedDownloadAttribution,
  extractDownloadAttributionTokenFromUrl,
} from "../src/download-attribution.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("download attribution token extraction", () => {
  it("extracts the token from the distributor path segment", () => {
    expect(
      extractDownloadAttributionTokenFromUrl(
        "https://download.open-design.ai/mac/arm64/oddl_Abc12345/Open-Design.dmg",
      ),
    ).toBe("oddl_Abc12345");
    expect(
      extractDownloadAttributionTokenFromUrl(
        "https://download.open-design.ai/windows/x64/token-123456/Open%20Design-setup.exe",
      ),
    ).toBe("token-123456");
  });

  it("does not treat GitHub release paths as attributed download URLs", () => {
    expect(
      extractDownloadAttributionTokenFromUrl(
        "https://github.com/nexu-io/open-design/releases/download/open-design-v1/Open-Design-mac-arm64.dmg",
      ),
    ).toBeNull();
  });
});

describe("packaged download attribution lifecycle", () => {
  it.each([
    { platform: "macos", source: "mac_where_froms" },
    { platform: "windows", source: "windows_zone_identifier" },
  ] as const)("posts the $platform token and source while preserving observations pending consent", async ({ platform, source }) => {
    const installerObservationRoot = await mkdtemp(join(tmpdir(), "od-download-attribution-"));
    onTestFinished(() => rm(installerObservationRoot, { recursive: true, force: true }));
    const token = "oddl_before_consent_123";
    const rawUrl = `https://download.open-design.ai/${platform}/x64/${token}/installer?token=secret#hash`;
    const observation = { token, rawUrl };
    const observationFile = join(installerObservationRoot, "download-attribution.json");
    await writeFile(observationFile, JSON.stringify(observation));
    const fetchClaim = vi.fn<typeof fetch>(async () => Response.json({
      ok: true, status: "pending_consent", found: true, pending: true, merged: false,
    }));
    vi.stubGlobal("fetch", fetchClaim);

    await claimPackagedDownloadAttribution({
      attribution: { token, rawUrl, source, platform },
      daemonUrl: "http://127.0.0.1:17000/",
      installerObservationRoot,
    });

    expect(fetchClaim).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:17000/api/attribution/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, source, platform }),
    });
    expect(JSON.parse(await readFile(observationFile, "utf8"))).toEqual(observation);
    await expect(readFile(join(installerObservationRoot, "download-attribution-handled.json"), "utf8"))
      .rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not re-submit a terminal installer observation on the next launch", async () => {
    const installerObservationRoot = await mkdtemp(join(tmpdir(), "od-download-attribution-"));
    onTestFinished(() => rm(installerObservationRoot, { recursive: true, force: true }));
    const rawUrl = "https://download.open-design.ai/windows/x64/oddl_terminal_123/Open-Design-setup.exe";
    await writeFile(join(installerObservationRoot, "download-attribution.json"), JSON.stringify({
      token: "oddl_terminal_123", rawUrl,
    }));
    const paths = { installerObservationRoot } as Parameters<typeof discoverPackagedDownloadAttribution>[0];
    const first = await discoverPackagedDownloadAttribution(paths);
    expect(first?.token).toBe("oddl_terminal_123");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true, status: "claimed", found: true, pending: false, merged: true,
    }), { status: 200 })));
    await claimPackagedDownloadAttribution({
      attribution: first,
      daemonUrl: "http://127.0.0.1:17000",
      installerObservationRoot,
    });
    expect(JSON.parse(await readFile(join(installerObservationRoot, "download-attribution-handled.json"), "utf8")))
      .toEqual({ token: "oddl_terminal_123", handledAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/) });
    expect(await discoverPackagedDownloadAttribution(paths)).toBeNull();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});
