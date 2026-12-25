import { win32 as path } from "node:path";

export function localWindowsPath(value: string): boolean {
  return /^[a-z]:[\\/]/i.test(value) && !/[<>:"|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(value.slice(2)) &&
    !value.split(/[\\/]/).some(part => /[. ]$/.test(part));
}

// Environment variables select a known installation layout, never an arbitrary search root.
export function windowsAgentRoots(home: string, env: NodeJS.ProcessEnv): { bins: string[]; nvm: string[]; fnm: string[] } {
  const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const roaming = env.APPDATA || path.join(home, "AppData", "Roaming");
  const programs = env.ProgramFiles || "C:\\Program Files";
  const roots = [home, local, roaming, programs].filter(localWindowsPath);
  function trusted(value: string | undefined, names: string[]): string[] {
    if (!value || !localWindowsPath(value)) return [];
    return roots.some(root => names.some(name => !path.relative(path.join(root, name), value)))
      ? [path.normalize(value)] : [];
  }
  const pnpm = trusted(env.PNPM_HOME, ["pnpm", ".pnpm"]);
  return {
    bins: [
      ...localWindowsPath(programs) ? [path.join(programs, "nodejs")] : [],
      ...localWindowsPath(local) ? [path.join(local, "Programs", "nodejs")] : [],
      ...trusted(env.NPM_CONFIG_PREFIX ?? env.npm_config_prefix, ["npm", ".npm-global", "nodejs", "Programs\\nodejs"]),
      ...pnpm, ...pnpm.map(root => path.join(root, "global", "5")),
    ],
    nvm: trusted(env.NVM_HOME, ["nvm", ".nvm"]),
    fnm: trusted(env.FNM_DIR, ["fnm", ".fnm"]),
  };
}
