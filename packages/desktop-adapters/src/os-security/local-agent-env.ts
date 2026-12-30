import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Centralized typed environment registry for Local Agent & Legacy 0.27.x migration.
 * Each key is selected individually to satisfy scripts/guard.ts F3 and keep
 * all process.env access audited in one Band 0 file.
 */
export interface LocalAgentEnvSnapshot {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly appData: string;
  readonly localAppData: string;
  readonly xdgConfigHome: string;
  readonly claudeConfigDir: string;
  readonly codexHome: string;
  readonly user: string;
  readonly logname: string;
  readonly username: string;
  readonly systemRoot: string;
  readonly userProfile: string;
  readonly temp: string;
  readonly tmp: string;
  readonly tmpdir: string;
  readonly display: string;
  readonly waylandDisplay: string;
  readonly xdgRuntimeDir: string;
  readonly dbusSessionBusAddress: string;
  readonly lang: string;
  readonly path: string;
  readonly mcpEndpointOverride: string;
  readonly namedKeys: Readonly<Record<string, string>>;
}

export const LEGACY_ENV_KEY_NAMES: readonly string[] = [
  "OD_OPENAI_API_KEY",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "AZURE_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_BASE_URL",
  "DEEPSEEK_API_KEY",
  "OD_VOLCENGINE_API_KEY",
  "ARK_API_KEY",
  "VOLCENGINE_API_KEY",
  "OD_GROK_API_KEY",
  "XAI_API_KEY",
  "OD_NANOBANANA_API_KEY",
  "GOOGLE_API_KEY",
  "GEMINI_API_KEY",
  "OD_IMAGEROUTER_API_KEY",
  "IMAGEROUTER_API_KEY",
  "OD_OPENROUTER_API_KEY",
  "OPENROUTER_API_KEY",
  "OD_CUSTOM_IMAGE_API_KEY",
  "CUSTOM_IMAGE_API_KEY",
  "OD_FAL_KEY",
  "FAL_KEY",
  "OD_LEONARDO_API_KEY",
  "LEONARDO_API_KEY",
  "OD_MINIMAX_API_KEY",
  "MINIMAX_API_KEY",
  "OD_ELEVENLABS_API_KEY",
  "ELEVENLABS_API_KEY",
  "OD_FISHAUDIO_API_KEY",
  "FISH_AUDIO_API_KEY",
  "OD_SENSEAUDIO_API_KEY",
  "SENSEAUDIO_API_KEY",
  "OD_AIHUBMIX_API_KEY",
  "AIHUBMIX_API_KEY",
];

function trimEnv(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function readLocalAgentEnv(): LocalAgentEnvSnapshot {
  const home = homedir();
  const namedKeys: Record<string, string> = {
    OD_OPENAI_API_KEY: trimEnv(process.env.OD_OPENAI_API_KEY),
    OPENAI_API_KEY: trimEnv(process.env.OPENAI_API_KEY),
    OPENAI_BASE_URL: trimEnv(process.env.OPENAI_BASE_URL),
    AZURE_API_KEY: trimEnv(process.env.AZURE_API_KEY),
    AZURE_OPENAI_API_KEY: trimEnv(process.env.AZURE_OPENAI_API_KEY),
    ANTHROPIC_API_KEY: trimEnv(process.env.ANTHROPIC_API_KEY),
    ANTHROPIC_BASE_URL: trimEnv(process.env.ANTHROPIC_BASE_URL),
    DEEPSEEK_API_KEY: trimEnv(process.env.DEEPSEEK_API_KEY),
    OD_VOLCENGINE_API_KEY: trimEnv(process.env.OD_VOLCENGINE_API_KEY),
    ARK_API_KEY: trimEnv(process.env.ARK_API_KEY),
    VOLCENGINE_API_KEY: trimEnv(process.env.VOLCENGINE_API_KEY),
    OD_GROK_API_KEY: trimEnv(process.env.OD_GROK_API_KEY),
    XAI_API_KEY: trimEnv(process.env.XAI_API_KEY),
    OD_NANOBANANA_API_KEY: trimEnv(process.env.OD_NANOBANANA_API_KEY),
    GOOGLE_API_KEY: trimEnv(process.env.GOOGLE_API_KEY),
    GEMINI_API_KEY: trimEnv(process.env.GEMINI_API_KEY),
    OD_IMAGEROUTER_API_KEY: trimEnv(process.env.OD_IMAGEROUTER_API_KEY),
    IMAGEROUTER_API_KEY: trimEnv(process.env.IMAGEROUTER_API_KEY),
    OD_OPENROUTER_API_KEY: trimEnv(process.env.OD_OPENROUTER_API_KEY),
    OPENROUTER_API_KEY: trimEnv(process.env.OPENROUTER_API_KEY),
    OD_CUSTOM_IMAGE_API_KEY: trimEnv(process.env.OD_CUSTOM_IMAGE_API_KEY),
    CUSTOM_IMAGE_API_KEY: trimEnv(process.env.CUSTOM_IMAGE_API_KEY),
    OD_FAL_KEY: trimEnv(process.env.OD_FAL_KEY),
    FAL_KEY: trimEnv(process.env.FAL_KEY),
    OD_LEONARDO_API_KEY: trimEnv(process.env.OD_LEONARDO_API_KEY),
    LEONARDO_API_KEY: trimEnv(process.env.LEONARDO_API_KEY),
    OD_MINIMAX_API_KEY: trimEnv(process.env.OD_MINIMAX_API_KEY),
    MINIMAX_API_KEY: trimEnv(process.env.MINIMAX_API_KEY),
    OD_ELEVENLABS_API_KEY: trimEnv(process.env.OD_ELEVENLABS_API_KEY),
    ELEVENLABS_API_KEY: trimEnv(process.env.ELEVENLABS_API_KEY),
    OD_FISHAUDIO_API_KEY: trimEnv(process.env.OD_FISHAUDIO_API_KEY),
    FISH_AUDIO_API_KEY: trimEnv(process.env.FISH_AUDIO_API_KEY),
    OD_SENSEAUDIO_API_KEY: trimEnv(process.env.OD_SENSEAUDIO_API_KEY),
    SENSEAUDIO_API_KEY: trimEnv(process.env.SENSEAUDIO_API_KEY),
    OD_AIHUBMIX_API_KEY: trimEnv(process.env.OD_AIHUBMIX_API_KEY),
    AIHUBMIX_API_KEY: trimEnv(process.env.AIHUBMIX_API_KEY),
  };

  return {
    platform: process.platform,
    home,
    appData: trimEnv(process.env.APPDATA) || join(home, "AppData", "Roaming"),
    localAppData: trimEnv(process.env.LOCALAPPDATA) || join(home, "AppData", "Local"),
    xdgConfigHome: trimEnv(process.env.XDG_CONFIG_HOME) || join(home, ".config"),
    claudeConfigDir: trimEnv(process.env.CLAUDE_CONFIG_DIR),
    codexHome: trimEnv(process.env.CODEX_HOME),
    user: trimEnv(process.env.USER),
    logname: trimEnv(process.env.LOGNAME),
    username: trimEnv(process.env.USERNAME),
    systemRoot: trimEnv(process.env.SystemRoot) || "C:\\Windows",
    userProfile: trimEnv(process.env.USERPROFILE),
    temp: trimEnv(process.env.TEMP),
    tmp: trimEnv(process.env.TMP),
    tmpdir: trimEnv(process.env.TMPDIR),
    display: trimEnv(process.env.DISPLAY),
    waylandDisplay: trimEnv(process.env.WAYLAND_DISPLAY),
    xdgRuntimeDir: trimEnv(process.env.XDG_RUNTIME_DIR),
    dbusSessionBusAddress: trimEnv(process.env.DBUS_SESSION_BUS_ADDRESS),
    lang: trimEnv(process.env.LANG),
    path: trimEnv(process.env.PATH),
    mcpEndpointOverride: trimEnv(process.env.OD_LOCAL_AGENT_MCP_URL),
    namedKeys,
  };
}
