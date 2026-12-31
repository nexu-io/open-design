import type { LocalAgentMessage, LocalAgentProviderId } from "@open-design/bridge-contract";

export interface LocalAgentInstructionContext {
  readonly providerId: LocalAgentProviderId;
  readonly cloudMcpConnected: boolean;
  readonly byokMediaAvailable: boolean;
  readonly toolNames: readonly string[];
}

const MAX_HISTORY_MESSAGES = 12;
const MAX_HISTORY_CHARS = 6_000;
const MAX_MESSAGE_SNIPPET = 700;

/**
 * Builds OpenDesign-aligned workspace instructions for Local Agent turns (Claude Code,
 * Codex CLI, and built-in Pi Agent), mirroring Super Agent's OpenDesign Kernel routing
 * without bundling cloud-only files into the desktop client.
 */
export function buildLocalAgentInstructions(ctx: LocalAgentInstructionContext): string {
  const providerIntro =
    ctx.providerId === "pi-byok"
      ? "You are the built-in Pi Local Agent running directly inside OpenDesign Desktop (using the user's local BYOK text model; keys never leave this device)."
      : "You are a Local Agent running inside OpenDesign Desktop via the user's local CLI, connected to OpenDesign through the local `opendesign` MCP server.";

  const byokMediaRule = ctx.byokMediaAvailable
    ? "- Local Multimodal BYOK is configured: when generating images, videos, or audio, prefer calling `opendesign_byok_media_generate` so generation routes directly through the user's local BYOK provider (zero cloud credits; keys stay local)."
    : "";

  if (!ctx.cloudMcpConnected) {
    const sections = [
      providerIntro,
      "Current MCP state: OpenDesign Cloud MCP is NOT connected yet, so OpenDesign Studio project/catalog/workflow tools (`opendesign_catalog`, `opendesign_project_write`, `opendesign_file_write`, `opendesign_present`) are currently unavailable.",
      byokMediaRule,
      "Rules while Cloud MCP is disconnected:",
      "- Do NOT invoke unrelated personal host skills or external plugins (such as personal `~/.agents/skills/*`, local design-atlas, or ad-hoc shell imagegen scripts) to simulate OpenDesign Studio deliverables.",
      "- Help the user directly with planning, copywriting, or local tasks you can genuinely execute (and `opendesign_byok_media_generate` if available).",
      "- If the user wants editable OpenDesign Studio canvases, official templates/workflows, or live right-hand Studio previews (Design, Game, Motion, TV), tell them concisely in their language to click the Connect MCP button in the top bar—they can authorize right inside this conversation and continue seamlessly without starting a new session.",
      "- Reply concisely in the user's language without dumping raw JSON or internal tool/skill names.",
    ].filter(Boolean);
    return sections.join("\n");
  }

  const hasOpenDesignKernel = ctx.toolNames.some(
    (name) => name.startsWith("opendesign_") || name.startsWith("openmotion_"),
  );
  const toolPrefixNote =
    ctx.providerId === "claude"
      ? "Use the registered OpenDesign MCP tools (`mcp__opendesign__opendesign_*` / `opendesign_*`) and MCP resources (`opendesign://workflow/...`)."
      : "Use the connected `opendesign` MCP server tools (`opendesign_*` / `openmotion_*`) and MCP resources (`opendesign://workflow/...`).";

  const sections = [
    providerIntro,
    toolPrefixNote,
    hasOpenDesignKernel
      ? [
          "OpenDesign Studio Workflows (always pass explicit `studio` = \"design\" | \"game\" | \"motion\" on project/file/verify/studio_action/present calls):",
          "1. Design Studio (interactive HTML websites, prototypes, social media cards, slide decks, posters, documents, dashboards): discover templates/skills/design-systems via `opendesign_catalog(studio=\"design\")`; create via `opendesign_project_write(action=\"create\", studio=\"design\", scenario=...)` or edit via `opendesign_file_write(action=\"write\", studio=\"design\", ...)`; verify via `opendesign_verify(studio=\"design\", ...)`; present live preview via `opendesign_present(target=\"artifact\", studio=\"design\", projectId=...)`.",
          "2. Game Studio (playable single-player games): read official guide `opendesign://workflow/game/start` via `opendesign_catalog(kind=\"workflows\", action=\"get\", id=\"game/start\")`; author files via `opendesign_project_write` / `opendesign_file_write(studio=\"game\")`; verify via `opendesign_verify(studio=\"game\")`; present via `opendesign_present(target=\"artifact\", studio=\"game\", projectId=...)`.",
          "3. Motion Studio (editable motion videos / HyperFrames): read `opendesign_catalog(kind=\"workflows\", action=\"get\", id=\"motion/start\")` and browse templates/skills via `opendesign_catalog(studio=\"motion\")`; author via `opendesign_project_write` / `opendesign_file_write(studio=\"motion\")`; present via `opendesign_present(target=\"artifact\", studio=\"motion\", projectId=...)`.",
          "4. Media, Assets & Brand Kits: use `opendesign_discover`, `opendesign_capability_run`, `opendesign_job_read(action=\"wait_all\", jobIds=[...])`, and `opendesign_asset_read` / `opendesign_present`.",
        ].join("\n")
      : "Use the connected `opendesign` MCP tools to discover OpenDesign workflows, templates, and studio actions before falling back to text-only answers.",
    byokMediaRule,
    "Rules:",
    "- Prefer OpenDesign official workflows/skills (`opendesign_catalog` and `opendesign://workflow/...` MCP resources) over unrelated personal host skills (`~/.agents/skills/*`, `~/.codex/plugins/*`, or ad-hoc local scripts).",
    "- Never read credential files or run shell commands to bypass approvals or failed tools.",
    "- Keep user-facing replies concise, scannable, in the user's language, and free of internal workflow/skill/tool names or raw JSON. Never fabricate unexecuted checks.",
  ].filter(Boolean);

  return sections.join("\n");
}

/**
 * Formats a compact transcript of prior turns when a local CLI thread must restart
 * seamlessly inside the same OpenDesign session (e.g. after Cloud MCP tools are
 * authorized or disconnected mid-conversation so the CLI reloads its MCP tool catalog).
 */
export function buildConversationHistoryDigest(
  history: readonly LocalAgentMessage[],
  reason = "Available OpenDesign MCP tools changed mid-conversation; continue seamlessly from the prior context below.",
): string {
  const relevant = history
    .filter((msg) => (msg.role === "user" || msg.role === "assistant") && msg.content.trim().length > 0)
    .slice(-MAX_HISTORY_MESSAGES);
  if (relevant.length === 0) return "";

  const lines: string[] = [];
  let totalChars = 0;
  for (const msg of relevant) {
    const speaker = msg.role === "user" ? "User" : "Assistant";
    const clean = msg.content.trim().replace(/\s+/g, " ");
    const snippet = clean.length > MAX_MESSAGE_SNIPPET ? `${clean.slice(0, MAX_MESSAGE_SNIPPET - 1)}…` : clean;
    const entry = `${speaker}: ${snippet}`;
    if (totalChars + entry.length > MAX_HISTORY_CHARS && lines.length > 0) break;
    lines.push(entry);
    totalChars += entry.length;
  }
  if (lines.length === 0) return "";

  return [
    `<opendesign-conversation-context note="${reason}">`,
    ...lines,
    "</opendesign-conversation-context>",
  ].join("\n");
}
