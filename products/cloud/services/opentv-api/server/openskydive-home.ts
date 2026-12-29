import os from 'node:os';
import path from 'node:path';

// OpenSkydive keeps downloaded local weights and its private Python runtime
// under the OpenTV data directory. OPENTV_OPENSKYDIVE_HOME can point an
// existing setup elsewhere; there is no other built-in location.
export function resolveOpenSkydiveHome(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  const explicit = env.OPENTV_OPENSKYDIVE_HOME?.trim();
  return explicit ? path.resolve(explicit) : path.join(home, '.opentv', 'openskydive');
}
