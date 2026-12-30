import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  assertBetaRun,
  buildBetaCard,
  parseBetaManifest,
  resolveBetaOutcome,
  type BetaJob,
  type BetaRelease,
  type BetaRun,
} from "../../../.github/scripts/notify-next-beta.js";

const version = "1.0.0-beta.5";
const manifest = { platforms: ["apple", "windows"], version };
const run = (conclusion: string): BetaRun => ({
  attempt: 1,
  branch: "next-beta-publish",
  conclusion,
  headSha: "0123456789abcdef0123456789abcdef01234567",
  id: 101,
  path: ".github/workflows/next-beta-publish.yml",
  status: "completed",
  url: "https://github.example/runs/1",
});
const job = (name: string, conclusion: string): BetaJob => ({
  conclusion,
  name,
  url: `https://github.example/jobs/${name.split(" ")[0]}`,
});
const assets = ["darwin-arm64.dmg", "darwin-x64.dmg", "win32-x64.exe"].map((suffix) => ({
  name: `OpenDesign-${version}-${suffix}`,
  url: `https://github.example/download/${suffix}`,
}));
const release = (runId = 101): BetaRelease => ({
  assets,
  body: `Notes\n\nOpenDesign desktop beta · 0123456789abcdef0123456789abcdef01234567 · run ${runId}\n`,
  draft: false,
});

describe("next desktop beta notification", () => {
  it("links every installer once the release is public and verified", () => {
    const text = JSON.stringify(buildBetaCard({
      jobs: [job("publish", "success"), job("public-check", "success")], manifest, release: release(), run: run("success"),
    }));
    expect(text).toContain("新客户端 1.0.0-beta.5 已发布");
    for (const { url } of assets) expect(text).toContain(url);
    expect(text).toContain("/commit/0123456789abcdef0123456789abcdef01234567");
    expect(text).toContain("https://github.example/runs/1");
  });

  it("warns when installers are public but a later check failed", () => {
    const text = JSON.stringify(buildBetaCard({
      jobs: [job("publish", "success"), job("proof / recheck (windows-2025, win32-x64)", "failure")],
      manifest,
      release: release(),
      run: run("failure"),
    }));
    expect(text).toContain("先不要推送更新");
    expect(text).toContain("[proof / recheck](https://github.example/jobs/proof)");
    expect(text).toContain(assets[2]!.url);
  });

  it.each(["failure", "cancelled"])("warns when publish ends in %s after making the installers public", (conclusion) => {
    const text = JSON.stringify(buildBetaCard({
      jobs: [job("publish", conclusion)], manifest, release: release(), run: run(conclusion),
    }));
    expect(text).toContain("先不要推送更新");
    expect(text).not.toContain("没有公开");
    for (const { url } of assets) expect(text).toContain(url);
  });

  it("does not credit a run with a release that another run published, or with a draft", () => {
    const jobs = [job("draft", "failure"), job("publish", "skipped")];
    const text = JSON.stringify(buildBetaCard({ jobs, manifest, release: release(1012), run: run("failure") }));
    expect(text).toContain("安装包没有公开");
    expect(text).not.toContain("download/");
    expect(resolveBetaOutcome(run("failure"), jobs, { ...release(), draft: true })).toBe("failed");
  });

  it("names the failed step and offers no download when nothing was published", () => {
    const text = JSON.stringify(buildBetaCard({
      jobs: [job("sign-windows", "failure"), job("publish", "skipped")], manifest, release: null, run: run("failure"),
    }));
    expect(text).toContain("打包失败");
    expect(text).toContain("sign-windows");
    expect(text).not.toContain("download/");
  });

  it("separates a cancelled run from a failed one", () => {
    expect(resolveBetaOutcome(run("cancelled"), [job("publish", "skipped")], null)).toBe("cancelled");
    expect(resolveBetaOutcome(run("cancelled"), [job("publish", "success")], release())).toBe("unverified");
    expect(resolveBetaOutcome(run("startup_failure"), [], null)).toBe("failed");
  });

  it("still reports a failure when the packaged commit has no usable manifest", () => {
    const text = JSON.stringify(buildBetaCard({
      jobs: [job("draft", "failure")], manifest: null, release: null, run: run("failure"),
    }));
    expect(text).toContain("新客户端 打包失败");
    expect(text).toContain("发布清单缺失或格式不对");
    expect(text).toContain("https://github.example/jobs/draft");
  });

  it("refuses runs whose conclusion does not describe the packages", () => {
    expect(() => assertBetaRun(run("success"))).not.toThrow();
    expect(() => assertBetaRun({ ...run("success"), attempt: 2 })).toThrow("rerun");
    expect(() => assertBetaRun({ ...run("success"), branch: "next" })).toThrow("not a desktop beta");
    expect(() => assertBetaRun({ ...run("success"), status: "waiting" })).toThrow("not finished");
  });

  it("rejects a manifest whose version is not a beta", () => {
    expect(parseBetaManifest(JSON.stringify(manifest))).toEqual(manifest);
    expect(() => parseBetaManifest('{"version":"1.0.0](https://evil.example)","platforms":[]}')).toThrow();
  });

  it("keeps the group credential on trusted default-branch code", async () => {
    const workflow = await readFile(
      join(import.meta.dirname, "../../../.github/workflows/notify-next-beta.yml"), "utf8",
    );
    expect(workflow).not.toContain("pull_request");
    expect(workflow).toContain("github.event.workflow_run.event == 'push'");
    expect(workflow).toContain("github.event.workflow_run.head_branch == 'next-beta-publish'");
    expect(workflow).toContain("github.event.workflow_run.head_repository.full_name == github.repository");
    expect(workflow).toContain("ref: ${{ github.event.repository.default_branch }}");
    expect(workflow).not.toMatch(/ref: .*head_(?:sha|branch)/u);
    expect(workflow).not.toContain(": write");
  });
});
