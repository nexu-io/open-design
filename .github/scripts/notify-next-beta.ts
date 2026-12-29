// Builds and posts the Feishu card for a finished `Next desktop beta` run.
// See .github/workflows/notify-next-beta.yml for when it runs and what it may read.

import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { FeishuAppClient, type FeishuCard } from "../../tools/release/src/notifications/feishu-app.ts";
import { requiredEnv } from "./lib/feishu/client.ts";

const REPOSITORY = "nexu-io/open-design";
const WORKFLOW_PATH = ".github/workflows/next-beta-publish.yml";
const PUBLISH_BRANCH = "next-beta-publish";
const MANIFEST_PATH = "packaging/release/beta.json";

const TARGETS = [
  { target: "darwin-arm64", group: "apple", label: "macOS（Apple 芯片）", extension: ".dmg" },
  { target: "darwin-x64", group: "apple", label: "macOS（Intel）", extension: ".dmg" },
  { target: "win32-x64", group: "windows", label: "Windows", extension: ".exe" },
] as const;

export type BetaRun = {
  attempt: number;
  branch: string;
  conclusion: string | null;
  headSha: string;
  id: number;
  path: string;
  status: string;
  url: string;
};
export type BetaJob = { conclusion: string | null; name: string; url: string };
export type BetaManifest = { platforms: string[]; version: string };
export type BetaAsset = { name: string; url: string };
export type BetaRelease = { assets: readonly BetaAsset[]; body: string; draft: boolean };

/** `published`: public and verified. `unverified`: public, but a later check did not pass. */
export type BetaOutcome = "cancelled" | "failed" | "published" | "unverified";

export function parseBetaManifest(source: string): BetaManifest {
  const value = JSON.parse(source) as Partial<BetaManifest> | null;
  if (typeof value?.version !== "string" || !/^\d+\.\d+\.\d+-beta\.\d+$/u.test(value.version)) {
    throw new Error("the beta manifest has no X.Y.Z-beta.N version");
  }
  const platforms = Array.isArray(value.platforms) ? value.platforms : [];
  return { platforms: platforms.filter((name) => typeof name === "string"), version: value.version };
}

/**
 * `publish` makes the release public before its last checks, so the job can fail or be cancelled
 * with installers already downloadable. The release itself says so: its notes name the commit
 * and run that built it, which also tells it apart from an earlier run of the same version.
 */
function isPublicReleaseOf(run: BetaRun, release: BetaRelease | null): boolean {
  if (release === null || release.draft) return false;
  const identity = ` · ${run.headSha} · run ${run.id}`;
  return release.body.split("\n").some((line) => line.trimEnd().endsWith(identity));
}

export function resolveBetaOutcome(
  run: BetaRun, jobs: readonly BetaJob[], release: BetaRelease | null,
): BetaOutcome {
  const publishPassed = jobs.some((job) => job.name === "publish" && job.conclusion === "success");
  if (publishPassed || isPublicReleaseOf(run, release)) return run.conclusion === "success" ? "published" : "unverified";
  return run.conclusion === "cancelled" ? "cancelled" : "failed";
}

const HEADERS: Record<BetaOutcome, { template: string; title: (name: string) => string }> = {
  cancelled: { template: "grey", title: (name) => `${name} 打包已取消` },
  failed: { template: "red", title: (name) => `${name} 打包失败` },
  published: { template: "green", title: (name) => `${name} 已发布` },
  unverified: { template: "orange", title: (name) => `${name} 已公开，但发布后检查没通过` },
};

const SUMMARIES: Record<BetaOutcome, string> = {
  cancelled: "安装包没有公开。",
  failed: "安装包没有公开。",
  published: "安装包已公开，发布后的检查全部通过。",
  unverified: "安装包已经可以下载，但发布后的检查没有全部通过，先不要推送更新。",
};

function link(label: string, url: string): string {
  return `[${label.replace(/[[\]]/gu, "")}](${url})`;
}

export function buildBetaCard(input: {
  jobs: readonly BetaJob[];
  /** Null when the packaged commit has no usable manifest, which fails the run at `draft`. */
  manifest: BetaManifest | null;
  /** The public release for the manifest's version, whichever run published it. */
  release: BetaRelease | null;
  run: BetaRun;
}): FeishuCard {
  const { jobs, manifest, release, run } = input;
  const outcome = resolveBetaOutcome(run, jobs, release);
  const targets = TARGETS.filter(({ group }) => manifest?.platforms.includes(group));
  const lines = [
    SUMMARIES[outcome],
    manifest === null
      ? "**版本**：没读到，发布清单缺失或格式不对"
      : `**平台**：${targets.map(({ label }) => label).join("、") || "未填写"}`,
    `**提交**：${link(run.headSha.slice(0, 10), `https://github.com/${REPOSITORY}/commit/${run.headSha}`)}`,
  ];

  if (manifest !== null && (outcome === "published" || outcome === "unverified")) {
    const downloads = targets.map(({ extension, label, target }) => {
      const name = `OpenDesign-${manifest.version}-${target}${extension}`;
      const asset = release?.assets.find((candidate) => candidate.name === name);
      return asset ? link(label, asset.url) : `${label}（没有找到安装包）`;
    });
    lines.push(`**下载**：${downloads.join(" · ")}`);
  }
  if (outcome === "failed" || outcome === "unverified") {
    const failed = jobs.filter(({ conclusion }) => conclusion === "failure" || conclusion === "timed_out");
    if (failed.length > 0) {
      lines.push(`**没通过的步骤**：${failed.map(({ name, url }) => link(name.split(" (")[0]!, url)).join("、")}`);
    }
  }
  lines.push(link("查看运行记录", run.url));

  const header = HEADERS[outcome];
  return {
    config: { wide_screen_mode: true },
    header: { template: header.template, title: { tag: "plain_text", content: header.title(manifest === null ? "新客户端" : `新客户端 ${manifest.version}`) } },
    elements: [{ tag: "div", text: { tag: "lark_md", content: lines.join("\n") } }],
  };
}

async function github(path: string, options: { accept?: string; allowMissing?: boolean } = {}): Promise<string | null> {
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/${path}`, {
    headers: {
      accept: options.accept ?? "application/vnd.github+json",
      authorization: `Bearer ${requiredEnv("GH_TOKEN")}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (response.status === 404 && options.allowMissing) return null;
  if (!response.ok) throw new Error(`GitHub API ${path.split("?")[0]} returned HTTP ${response.status}`);
  return await response.text();
}

/** Packaging jobs only run on the first attempt, so a later attempt says nothing about the packages. */
export function assertBetaRun(run: BetaRun): void {
  if (run.path !== WORKFLOW_PATH || run.branch !== PUBLISH_BRANCH) {
    throw new Error("not a desktop beta packaging run");
  }
  if (run.status !== "completed") throw new Error("the packaging run has not finished");
  if (run.attempt !== 1) throw new Error("the packaging run was rerun, so its conclusion no longer describes the packages");
}

function readBetaManifest(source: string | null): BetaManifest | null {
  if (source === null) return null;
  try {
    return parseBetaManifest(source);
  } catch (error) {
    console.warn(`::warning::${MANIFEST_PATH} is unusable: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function readBetaRelease(source: string | null): BetaRelease | null {
  if (source === null) return null;
  const raw = JSON.parse(source) as {
    assets: { browser_download_url: string; name: string }[]; body: string | null; draft: boolean;
  };
  return {
    assets: raw.assets.map((asset) => ({ name: asset.name, url: asset.browser_download_url })),
    body: raw.body ?? "",
    draft: raw.draft,
  };
}

async function loadBetaCard(runId: string): Promise<FeishuCard> {
  const raw = JSON.parse((await github(`actions/runs/${runId}`))!) as {
    conclusion: string | null; head_branch: string; head_sha: string; html_url: string; id: number; path: string;
    run_attempt: number; status: string;
  };
  const run: BetaRun = {
    attempt: raw.run_attempt, branch: raw.head_branch, conclusion: raw.conclusion, headSha: raw.head_sha,
    id: raw.id, path: raw.path, status: raw.status, url: raw.html_url,
  };
  assertBetaRun(run);

  const [jobList, manifestSource] = await Promise.all([
    github(`actions/runs/${runId}/attempts/1/jobs?per_page=100`),
    github(`contents/${MANIFEST_PATH}?ref=${run.headSha}`, { accept: "application/vnd.github.raw+json", allowMissing: true }),
  ]);
  const jobs = (JSON.parse(jobList!) as { jobs: { conclusion: string | null; html_url: string; name: string }[] })
    .jobs.map((job) => ({ conclusion: job.conclusion, name: job.name, url: job.html_url }));
  const manifest = readBetaManifest(manifestSource);
  const releaseSource = manifest === null
    ? null
    : await github(`releases/tags/desktop-next-v${manifest.version}`, { allowMissing: true });
  return buildBetaCard({ jobs, manifest, release: readBetaRelease(releaseSource), run });
}

async function main(): Promise<void> {
  const runId = requiredEnv("RUN_ID");
  if (!/^\d+$/u.test(runId)) throw new Error("RUN_ID must be a numeric run id");
  const card = await loadBetaCard(runId);

  const preview = JSON.stringify(card, null, 2);
  console.log(preview);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`json\n${preview}\n\`\`\`\n`);
  }
  if (process.env.SEND !== "true") {
    console.log("Preview only; nothing was posted.");
    return;
  }
  const { FEISHU_APP_ID: appId, FEISHU_APP_SECRET: appSecret, FEISHU_CHAT_ID: chatId } = process.env;
  if (!appId || !appSecret || !chatId) {
    console.log("::warning::The Feishu app or group is not configured, so the card was not posted.");
    return;
  }
  await new FeishuAppClient({ appId, appSecret }).sendCard(chatId, card);
  console.log("Posted the card.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
