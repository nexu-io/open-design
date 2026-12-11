import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";

export type SourceKind = "motion" | "unsupported" | "unknown";
const reasons = [
  "INVALID_TITLE", "ARCHIVE_SIZE", "ARCHIVE_MISMATCH", "INVALID_ZIP", "INVALID_PATH",
  "UNSUPPORTED_KIND", "MISSING_ENTRY", "INVALID_UTF8", "TEXT_SIZE", "INVALID_METADATA",
  "MISSING_REFERENCE", "OFFLINE_POLICY", "UNSUPPORTED_CONTENT", "INVALID_MEDIA",
  "RENDER_LINT", "PREFLIGHT_UNAVAILABLE",
] as const;
export type Reason = typeof reasons[number];
export type Classification = { outcome: "eligible"; version: 1 } | { outcome: "stay_on_old"; reason: Reason };
export interface PreflightTool {
  node: string;
  checker: string;
  checkerSha256: string;
  ffmpeg: string;
  ffmpegSha256: string;
}
interface FrozenSpec { title: string; archiveSha256: string; bytes: number }

export function verifyToolFile(file: string, expected: string) {
  if (!/^[a-f0-9]{64}$/.test(expected) || realpathSync(file) !== file || !lstatSync(file).isFile() ||
      createHash("sha256").update(readFileSync(file)).digest("hex") !== expected) {
    throw new Error("Unverified local preflight tool");
  }
}

// Pass exactly the frozen archive bytes on stdin. The standalone checker is
// pinned to the locally built Next demo artifact; neither tool executes project
// scripts or contacts a server. No source project paths are accepted.
export function classifyFrozenArchive(tool: PreflightTool, spec: FrozenSpec, archive: Buffer, sourceKind: SourceKind): Classification {
  try {
    verifyToolFile(tool.checker, tool.checkerSha256);
    verifyToolFile(tool.ffmpeg, tool.ffmpegSha256);
    if (archive.length > 20 * 1024 * 1024 || archive.length === 0) return { outcome: "stay_on_old", reason: "ARCHIVE_SIZE" };
    if (archive.length !== spec.bytes || createHash("sha256").update(archive).digest("hex") !== spec.archiveSha256) {
      return { outcome: "stay_on_old", reason: "ARCHIVE_MISMATCH" };
    }
    const result: unknown = JSON.parse(execFileSync(tool.node, [tool.checker], {
      input: JSON.stringify({ ...spec, archiveBase64: archive.toString("base64"), sourceKind }),
      encoding: "utf8", timeout: 90_000, maxBuffer: 64 * 1024,
      env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", MOTION_MIGRATION_DEMO_FFMPEG: tool.ffmpeg },
      stdio: ["pipe", "pipe", "ignore"],
    }));
    if (result && typeof result === "object") {
      const row = result as { outcome?: unknown; version?: unknown; reason?: unknown };
      if (row.outcome === "eligible" && row.version === 1) return { outcome: "eligible", version: 1 };
      if (row.outcome === "stay_on_old" && reasons.includes(row.reason as Reason)) {
        return { outcome: "stay_on_old", reason: row.reason as Reason };
      }
    }
  } catch { /* A missing, changed or failed local checker must fail closed. */ }
  return { outcome: "stay_on_old", reason: "PREFLIGHT_UNAVAILABLE" };
}

export const reasonLabels: Record<Reason, string> = {
  INVALID_TITLE: "项目名称不兼容",
  ARCHIVE_SIZE: "项目超出导入大小限制",
  ARCHIVE_MISMATCH: "项目快照已变化",
  INVALID_ZIP: "项目归档或文件名不兼容",
  INVALID_PATH: "项目文件路径不兼容",
  UNSUPPORTED_KIND: "此项目类型暂不能在 Next 中编辑",
  MISSING_ENTRY: "缺少兼容的项目入口",
  INVALID_UTF8: "项目文本编码不兼容",
  TEXT_SIZE: "项目文本文件超出限制",
  INVALID_METADATA: "项目元数据无法解析",
  MISSING_REFERENCE: "项目引用的本地文件缺失",
  OFFLINE_POLICY: "项目依赖外部资源或无法确认离线运行",
  UNSUPPORTED_CONTENT: "项目包含暂不支持的文件或编辑元数据",
  INVALID_MEDIA: "项目媒体无法解码",
  RENDER_LINT: "项目无法通过 Motion 渲染检查",
  PREFLIGHT_UNAVAILABLE: "本地兼容性检查未能完成",
};
