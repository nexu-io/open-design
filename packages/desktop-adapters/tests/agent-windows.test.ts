import assert from "node:assert/strict";
import { it } from "node:test";
import { localWindowsPath, windowsAgentRoots } from "../dist/os-security/agent-windows.js";

const home = "D:\\Users\\测试 User";
const local = home + "\\AppData\\Local";

it("includes Windows npm and pnpm packages and version manager roots without PATH", () => {
  const result = windowsAgentRoots(home, {
    ProgramFiles: "D:\\Program Files", NPM_CONFIG_PREFIX: home + "\\.npm-global",
    PNPM_HOME: local + "\\pnpm", NVM_HOME: home + "\\.nvm", FNM_DIR: home + "\\.fnm",
  });
  assert.deepEqual(result, {
    bins: ["D:\\Program Files\\nodejs", local + "\\Programs\\nodejs", home + "\\.npm-global",
      local + "\\pnpm", local + "\\pnpm\\global\\5"],
    nvm: [home + "\\.nvm"], fnm: [home + "\\.fnm"],
  });
});

it("ignores arbitrary prefixes, project folders, network shares and drive-relative paths", () => {
  const defaults = windowsAgentRoots(home, {});
  for (const value of ["C:nodejs", "\\nodejs", "//server/share", "\\\\wsl$\\Ubuntu", "\\\\?\\C:\\npm",
    home + "\\x\\..\\npm", home + "\\npm:stream", home + "\\npm.\\bin", home + "\\npm\n"]) {
    assert.equal(localWindowsPath(value), false, value);
  }
  for (const root of ["C:\\other", home + "\\repo", home + "\\Downloads", "\\\\server\\share"]) {
    assert.deepEqual(windowsAgentRoots(home, {
      NPM_CONFIG_PREFIX: root + "\\npm", PNPM_HOME: root + "\\pnpm", NVM_HOME: root + "\\nvm",
      FNM_DIR: root + "\\fnm", PATH: root,
    }), defaults);
  }
});
