import type { RuntimeAgentDef } from './types.js';

/**
 * The shipped runtime whose launch behavior a definition follows.
 *
 * A local profile runs under its own id (selection, run ownership, history)
 * but launches the way its base runtime does. Code that branches on launch
 * behavior, such as the spawn environment or OpenCode plugins, reads this
 * instead of `def.id`, so a profile gets that behavior without its id being
 * listed anywhere. Shipped definitions return their own id.
 */
export function runtimeBaseAgentId(
  def: Pick<RuntimeAgentDef, 'id' | 'baseAgentId'>,
): string {
  return def.baseAgentId ?? def.id;
}

/**
 * The id whose `*_BIN` override and packaged executable apply to `def`.
 *
 * A profile that sets its own `bin` owns its executable. A profile that keeps
 * the default executable resolves it exactly like its base runtime.
 */
export function executableAgentId(
  def: Pick<RuntimeAgentDef, 'id' | 'baseAgentId' | 'inheritsBaseExecutable'>,
): string {
  return def.inheritsBaseExecutable && def.baseAgentId ? def.baseAgentId : def.id;
}

/**
 * The id `spawnEnvForAgent` prepares the child environment for.
 *
 * A profile gets its base runtime's spawn env (Claude's todo-tool flag,
 * `CODEX_HOME`, OpenCode/MiMo project-config isolation). AMR is the
 * exception: its env binds the child to the daemon's own Vela account, and
 * the rest of the AMR run path (control session, billing actor, model scope)
 * keys off the `amr` id itself. Giving a profile only the env half would make
 * it half an AMR run, so an AMR-based profile keeps the generic env.
 */
export function spawnEnvAgentId(
  def: Pick<RuntimeAgentDef, 'id' | 'baseAgentId'>,
): string {
  const baseId = runtimeBaseAgentId(def);
  return baseId === 'amr' && def.id !== 'amr' ? def.id : baseId;
}
