import { turnHeaders } from '../local-auth.ts';
import { appendFile, chmod, copyFile, lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { isMap, parseDocument } from 'yaml';
import { studioTurnEndpoint } from '../../mcp/turn-bridge.ts';
import { location } from '../agent-models/adapters/hermes.ts';
import { decode, readBytes, restrictWindows } from '../agent-models/engine/io.ts';
import type { AgentContext } from '../agent-models/types.ts';
import { DEFAULT_MCP_TOOL_TIMEOUT_SEC } from '../mcp/hosts.ts';

async function present(path: string, directory = false) {
  const stat = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat) return false;
  if (directory ? !stat.isDirectory() : !stat.isFile()) {
    throw new Error('Hermes profile requires regular files and directories without symbolic links.');
  }
  return true;
}

// Hermes -z reads MCP servers only from the active profile. Its stdio
// allowlist drops OPENTV_MCP_URL, so give this one process an HTTP binding.
export async function stageHermesSession(env: NodeJS.ProcessEnv, url: string) {
  const endpoint = studioTurnEndpoint(url);
  if (!endpoint) throw new Error('Hermes needs a scoped Studio MCP endpoint.');
  const { file } = await location({
    env, home: env.HOME || env.USERPROFILE || homedir(), platform: process.platform as AgentContext['platform'],
    readText: async path => {
      if (!await present(dirname(path), true)) return null;
      return decode(await readBytes(path)).replace(/^\uFEFF/, '');
    },
    exists: async path => present(path, true),
  });
  const source = dirname(file);
  const parent = basename(dirname(source));
  const named = (process.platform === 'win32' ? parent.toLowerCase() : parent) === 'profiles';
  const root = named ? dirname(dirname(source)) : source;
  const profiles = join(root, 'profiles');
  if (!await present(root, true)) await mkdir(root, { recursive: true, mode: 0o700 });
  if (!await present(profiles, true)) await mkdir(profiles, { recursive: true, mode: 0o700 });
  if (named) await present(source, true);
  const config = parseDocument(decode(await readBytes(file)));
  if (config.errors.length || (config.contents && !isMap(config.contents))) {
    throw new Error('Invalid Hermes profile configuration.');
  }
  config.set('mcp_servers', { opentv: { url: endpoint.href, ...turnHeaders(url), timeout: DEFAULT_MCP_TOOL_TIMEOUT_SEC } });
  const home = await mkdtemp(join(profiles, 'opentv-'));
  const cleanup = async () => {
    if (await present(root, true) && await present(profiles, true)) {
      await rm(home, { recursive: true, force: true, maxRetries: 3 });
    }
  };
  try {
    if (process.platform === 'win32') await restrictWindows(home);
    await writeFile(join(home, 'config.yaml'), config.toString(), { flag: 'wx', mode: 0o600 });
    // Hermes already has read-only fallback to root/auth.json. Only a named
    // profile's own auth store and dotenv need isolated copies, since Hermes
    // may rewrite both. Never link them back to the user's originals.
    await present(join(root, 'auth.json'));
    for (const name of named ? ['.env', 'auth.json'] : ['.env']) {
      const from = join(source, name);
      if (!await present(from)) continue;
      const to = join(home, name);
      await copyFile(from, to, constants.COPYFILE_EXCL);
      await chmod(to, 0o600);
      if (name === '.env') {
        // python-dotenv uses override=True; keep a profile's HERMES_HOME
        // declaration from silently switching back to an unscoped server.
        await appendFile(to, '\nHERMES_HOME=' + JSON.stringify(home) + '\nHERMES_HOME_MODE=0700\n');
      }
    }
    return { home, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
