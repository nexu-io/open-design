import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  currentStamp: vi.fn(),
  electronExit: vi.fn(),
  electronPath: vi.fn(),
  existingDaemon: vi.fn(),
  inspect: vi.fn(),
  owner: vi.fn(),
  runHeadless: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    commandLine: { appendSwitch() {} },
    exit: mocks.electronExit,
    getAppPath: () => "/unused",
    getPath: mocks.electronPath,
  },
  dialog: {},
  net: {},
  protocol: { registerSchemesAsPrivileged() {} },
}));
vi.mock("@open-design/desktop/main", () => ({
  applyLoopbackConnectionLimitSwitch() {},
  applyOsLocaleSwitch() {},
}));
vi.mock("@open-design/sidecar", async (original) => ({
  ...await original<typeof import("@open-design/sidecar")>(),
  bootstrapSidecarProcess: mocks.bootstrap,
  readCurrentSidecarStamp: mocks.currentStamp,
}));
vi.mock("../src/headless-runtime.js", async (original) => ({
  ...await original<typeof import("../src/headless-runtime.js")>(),
  runPackagedHeadless: mocks.runHeadless,
  runPackagedMcpActionAgainstExistingDaemon: mocks.existingDaemon,
}));
vi.mock("../src/launcher-after-quit.js", async (original) => ({
  ...await original<typeof import("../src/launcher-after-quit.js")>(),
  findExistingPackagedDesktopOwner: mocks.owner,
  inspectExistingDesktopForLauncher: mocks.inspect,
}));

const ENTRY = "/app/resources/app/node_modules/@open-design/packaged/dist/linux-headless.mjs";
const stamp = {
  app: "desktop",
  channel: "stable",
  mode: "headless",
  namespace: "linux-headless-test",
  source: "packaged",
};

type Generation = { args: string[]; env: NodeJS.ProcessEnv };

const realArgv = process.argv;
const realPlatform = process.platform;
let root: string;
let nodeExit: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  root = await mkdtemp(join(tmpdir(), "od-linux-headless-"));
  const resources = join(root, "resources");
  await mkdir(join(resources, "app"), { recursive: true });
  await writeFile(join(resources, "app", "package.json"), JSON.stringify({ name: "x", productName: "Open Design" }));
  await writeFile(join(resources, "open-design-config.json"), JSON.stringify({
    appVersion: "1.2.3",
    namespace: stamp.namespace,
  }));
  Object.defineProperty(process, "resourcesPath", { configurable: true, value: resources });
  for (const name of ["OD_DATA_DIR", "OD_PACKAGED_CONFIG_PATH", "OD_PACKAGED_NAMESPACE", "OD_PACKAGED_NAMESPACE_BASE_ROOT"]) {
    vi.stubEnv(name, undefined);
  }
  vi.stubEnv("HOME", join(root, "home"));
  vi.stubEnv("XDG_CONFIG_HOME", undefined);
  vi.stubEnv("ELECTRON_RUN_AS_NODE", undefined);
  nodeExit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  mocks.electronPath.mockReturnValue(join(root, "electron-user-data"));
  mocks.currentStamp.mockImplementation(() => { throw new Error("no stamp"); });
  mocks.existingDaemon.mockResolvedValue(false);
  mocks.owner.mockResolvedValue(null);
  mocks.inspect.mockResolvedValue({ action: "continue", reason: "not-running" });
  mocks.bootstrap.mockResolvedValue(true);
});

afterEach(async () => {
  process.argv = realArgv;
  Object.defineProperty(process, "platform", { value: realPlatform });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Reflect.deleteProperty(process, "resourcesPath");
  await rm(root, { recursive: true, force: true });
});

/** Run the Node entry the way `od mcp` and its supervisor do. */
async function runNodeEntry(...args: string[]): Promise<void> {
  vi.stubEnv("ELECTRON_RUN_AS_NODE", "1");
  process.argv = ["/app/open-design", ENTRY, ...args];
  await import("../src/linux-headless-entry.js");
}

async function runElectronEntry(platform: NodeJS.Platform, args: string[]): Promise<void> {
  Object.defineProperty(process, "platform", { value: platform });
  process.argv = ["/app/open-design", ...args];
  await import("../src/index.js");
  await vi.waitFor(() => expect(mocks.electronExit).toHaveBeenCalledWith(0));
}

function generation(): Generation | undefined {
  expect(mocks.bootstrap).toHaveBeenCalledTimes(1);
  return mocks.bootstrap.mock.calls[0]?.[2] as Generation | undefined;
}

// Chromium aborts the browser process when its GPU process is killed and
// cannot be relaunched, so a runtime without a window must not host one (#9812).
describe("Linux headless Node entry", () => {
  it("launches its generation in Node mode on the installed app's own data root", async () => {
    await runNodeEntry("--headless");
    await vi.waitFor(() => expect(nodeExit).toHaveBeenCalledWith(0));
    const launch = generation();
    expect(launch?.env.ELECTRON_RUN_AS_NODE).toBe("1");
    expect(launch?.args[0]).toMatch(/[\\/]linux-headless\.mjs$/u);
    expect(launch?.args.slice(1)).toEqual(["--headless"]);
    const [launchStamp, resources] = mocks.bootstrap.mock.calls[0]!;
    expect(launchStamp).toEqual(stamp);
    expect(resources.dataRoot).toBe(
      join(root, "home", ".config", "Open Design", "namespaces", stamp.namespace, "data"),
    );
    expect(mocks.electronPath).not.toHaveBeenCalled();
    expect(mocks.runHeadless).not.toHaveBeenCalled();
  });

  it("gives an MCP install to a daemon that is already healthy", async () => {
    mocks.existingDaemon.mockResolvedValue(true);
    await runNodeEntry("--headless", "--mcp-install", "codex");
    await vi.waitFor(() => expect(nodeExit).toHaveBeenCalledWith(0));
    expect(mocks.existingDaemon).toHaveBeenCalledWith({ headless: true, mcpInstallAgent: "codex" }, stamp);
    expect(mocks.bootstrap).not.toHaveBeenCalled();
  });

  it("refuses an MCP install while a desktop without a healthy daemon owns the namespace", async () => {
    mocks.owner.mockResolvedValue({ stamp: { ...stamp, mode: "runtime" } });
    const log = vi.spyOn(console, "error").mockReturnValue(undefined);
    await runNodeEntry("--headless", "--mcp-install", "codex");
    await vi.waitFor(() => expect(nodeExit).toHaveBeenCalledWith(1));
    expect(mocks.owner).toHaveBeenCalledWith(stamp, { modes: ["runtime", "headless"] });
    expect(String(log.mock.calls[0]?.[1])).toContain("existing runtime desktop runtime has no healthy daemon");
    expect(mocks.bootstrap).not.toHaveBeenCalled();
  });

  it("starts nothing when a windowed or headless app already owns the namespace", async () => {
    mocks.inspect.mockResolvedValue({ action: "exit", reason: "existing-focused" });
    await runNodeEntry("--headless");
    await vi.waitFor(() => expect(nodeExit).toHaveBeenCalledWith(0));
    expect(mocks.inspect).toHaveBeenCalledWith(stamp, expect.objectContaining({ modes: ["runtime", "headless"] }));
    expect(mocks.bootstrap).not.toHaveBeenCalled();
  });

  it("runs the runtime in the supervised generation without repeating the launcher's MCP checks", async () => {
    mocks.currentStamp.mockReturnValue({ ...stamp, channel: "beta", source: "tools-pack" });
    mocks.bootstrap.mockResolvedValue(false);
    await runNodeEntry("--headless", "--mcp-install", "codex");
    await vi.waitFor(() => expect(mocks.runHeadless).toHaveBeenCalledTimes(1));
    // No launch override: MCP registrations keep naming the installed app.
    expect(mocks.runHeadless).toHaveBeenCalledWith(
      expect.objectContaining({ appVersion: "1.2.3", namespace: stamp.namespace }),
      { headless: true, mcpInstallAgent: "codex" },
    );
    expect(mocks.bootstrap.mock.calls[0]?.[0]).toEqual({ ...stamp, channel: "beta", source: "tools-pack" });
    expect(mocks.existingDaemon).not.toHaveBeenCalled();
    expect(mocks.owner).not.toHaveBeenCalled();
    expect(mocks.inspect).toHaveBeenCalledTimes(1);
    expect(mocks.inspect).toHaveBeenCalledWith(
      { ...stamp, channel: "beta", source: "tools-pack" },
      expect.objectContaining({ incomingVersion: "1.2.3" }),
    );
  });

  it("leaves the generation when another app won the start-up race", async () => {
    mocks.currentStamp.mockReturnValue(stamp);
    mocks.bootstrap.mockResolvedValue(false);
    mocks.inspect.mockResolvedValue({ action: "exit", reason: "existing-focused" });
    await runNodeEntry("--headless");
    await vi.waitFor(() => expect(nodeExit).toHaveBeenCalledWith(0));
    expect(mocks.runHeadless).not.toHaveBeenCalled();
  });
});

describe("packaged Electron entry", () => {
  it("moves a Linux headless launch to the Node entry and keeps Electron's data root", async () => {
    await runElectronEntry("linux", ["--headless"]);
    const launch = generation();
    expect(launch?.args[0]).toMatch(/[\\/]linux-headless\.mjs$/u);
    expect(launch?.args.slice(1)).toEqual(["--headless"]);
    expect(launch?.env.ELECTRON_RUN_AS_NODE).toBe("1");
    // A --user-data-dir switch is only visible to Electron.
    expect(launch?.env.OD_PACKAGED_NAMESPACE_BASE_ROOT).toBe(join(root, "electron-user-data", "namespaces"));
    expect(process.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it.each([
    ["a windowed Linux launch", "linux", []],
    ["a Windows headless launch", "win32", ["--headless"]],
    ["a macOS headless MCP install", "darwin", ["--headless", "--mcp-install", "codex"]],
  ] as const)("keeps the Electron generation for %s", async (_name, platform, args) => {
    await runElectronEntry(platform, [...args]);
    expect(generation()).toBeUndefined();
  });
});
