/** OpenMotion setup sources, the same ones its template "Use with Agent" prompts cite. */
export const OPENMOTION_SKILL_URL =
  "https://github.com/nexu-io/openmotion/blob/main/skills/openmotion/SKILL.md";
export const OPENMOTION_README_URL =
  "https://github.com/nexu-io/openmotion#quick-start";
export const OPENMOTION_INSTALL_URL =
  "https://releases.open-design.ai/open-motion/install.md";
export const OPENMOTION_SITE_URL = "https://open-design.ai";

/** The public, read-only entry document an Agent can fetch, without viewer-only params. */
export function gameSourceUrl(resourceUrl: string, base?: string): string {
  try {
    const url = new URL(resourceUrl, base);
    url.searchParams.delete("commentBridge");
    return url.toString();
  } catch {
    return resourceUrl;
  }
}

/** The share link a viewer would pass on, without presentation params. */
export function gameShareUrl(href: string): string {
  try {
    const url = new URL(href);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return href;
  }
}

/** The link a player passes on: the share page in game presentation, nothing else. */
export function gamePlayUrl(href: string): string {
  try {
    const url = new URL(href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("kind", "game");
    return url.toString();
  } catch {
    return href;
  }
}

/**
 * One-click Remix: an instruction the viewer pastes into their own Agent.
 * It installs/connects OpenMotion only when missing, then by default hands the
 * Remix task to OpenMotion Super Agent through `/agent?mode=game&prompt=…`
 * (prefilled, never auto-sent). The Agent builds the game itself only when it
 * cannot open Super Agent.
 */
export function gameRemixTask(input: {
  title: string;
  shareUrl: string;
  sourceUrl: string;
  locale: string;
}): string {
  const title = input.title.trim() || "Untitled game";
  if (input.locale === "zh-CN")
    return [
      `Remix 这个游戏：《${title}》`,
      `试玩链接：${input.shareUrl}`,
      `源码入口（公开只读）：${input.sourceUrl}`,
      "1. 阅读 openmotion://workflow/game/start，再用 openmotion_game_create 新建一个游戏。",
      "2. 读取源码入口，以及它引用的同目录文件（如 client.js、logic.js、样式和素材），弄清玩法、操作、关卡和胜负规则。",
      "3. 先问我想改什么（玩法、角色、美术风格、关卡）；我没说就保留核心玩法，换一套原创的角色、名字和美术，不照搬原作的素材。",
      "4. 用 openmotion_game_write_files 写入新游戏；用 openmotion_game_simulate 和 openmotion_game_validate 自测通过后，打开给我试玩。",
    ].join("\n");
  return [
    `Remix this game: "${title}"`,
    `Play link: ${input.shareUrl}`,
    `Source entry (public, read-only): ${input.sourceUrl}`,
    "1. Read openmotion://workflow/game/start, then create a new game with openmotion_game_create.",
    "2. Read the source entry and the files it references next to it (such as client.js, logic.js, styles and assets) to learn the gameplay, controls, levels and win/lose rules.",
    "3. Ask me what to change (gameplay, characters, art style, levels). If I don't say, keep the core gameplay and make original characters, names and art; do not copy the original assets.",
    "4. Write the new game with openmotion_game_write_files, self-test with openmotion_game_simulate and openmotion_game_validate, then open it for me to play.",
  ].join("\n");
}

export function gameRemixPrompt(input: {
  title: string;
  shareUrl: string;
  sourceUrl: string;
  locale: string;
}): string {
  const title = input.title.trim() || "Untitled game";
  const task = gameRemixTask(input);
  if (input.locale === "zh-CN") {
    return [
      `用 OpenMotion Remix 这个游戏：《${title}》`,
      "",
      "第一步：OpenMotion 安装与接入（当前 Agent 还没装或没连上 OpenMotion MCP 时先做）：",
      "1. 先检查当前 Agent 是否已连接 openmotion MCP、能看到 openmotion_game_* 工具；已连接就跳过安装。",
      `2. 未连接时，先阅读 OpenMotion 主 Skill（${OPENMOTION_SKILL_URL}）、快速开始（${OPENMOTION_README_URL}）和安装指南（${OPENMOTION_INSTALL_URL}）。`,
      "3. 优先复用本机已有的 OpenMotion 安装与工作区（保留已有工程、凭据和其他 MCP 配置），只在未安装时安装。接入本机 stdio openmotion MCP，重新加载工具后调用 openmotion_get_project 验证连接成功再继续。只写入配置不代表连接成功，遇到阻碍请直接说明。",
      "",
      "第二步：交给 OpenMotion Super Agent（默认这样做）：",
      "1. 调用 openmotion_open_preview（embedded=false），从返回的地址里取本机 OpenMotion 的 origin（协议 + 主机 + 端口）。",
      "2. 在我电脑的默认浏览器里打开：<origin>/agent?mode=game&prompt=<下面「Remix 任务」整段的 URL 编码>。Super Agent 会新建对话并把任务填进输入框。",
      "3. 告诉我：已在 OpenMotion Super Agent 里打开，检查后点发送。到这里就结束，不要自己做游戏。",
      "4. 只有打不开浏览器或 OpenMotion 时，才由你按下面的「Remix 任务」自己完成。",
      "",
      "Remix 任务：",
      task,
    ].join("\n");
  }
  return [
    `Remix this game with OpenMotion: "${title}"`,
    "",
    "Step 1. OpenMotion setup (do this first if OpenMotion MCP is not installed or connected in this Agent):",
    "1. Check whether the `openmotion` MCP server is connected and `openmotion_game_*` tools are available. If so, skip setup.",
    `2. Otherwise read the OpenMotion Skill (${OPENMOTION_SKILL_URL}), Quick Start (${OPENMOTION_README_URL}) and installation guide (${OPENMOTION_INSTALL_URL}).`,
    "3. Reuse any existing local OpenMotion installation and workspace first (preserve projects, credentials and other MCP settings); install only if missing. Connect the local stdio `openmotion` MCP server, reload tools, and verify with `openmotion_get_project` before continuing. Writing config alone does not prove connection; report any blocker.",
    "",
    "Step 2. Hand it to OpenMotion Super Agent (default):",
    "1. Call openmotion_open_preview (embedded=false) and take the local OpenMotion origin (scheme + host + port) from the returned URL.",
    "2. Open in my default browser: <origin>/agent?mode=game&prompt=<URL-encoded Remix task below>. Super Agent starts a new chat with the task filled in.",
    "3. Tell me it is open in OpenMotion Super Agent and that I should review it and press send. Stop there; do not build the game yourself.",
    "4. Only if you cannot open the browser or OpenMotion, complete the Remix task below yourself.",
    "",
    "Remix task:",
    task,
  ].join("\n");
}
