import { readFile } from 'node:fs/promises';
import { firstServiceToken } from '../../shelf/client.ts';
import { gameServiceFetch } from '../../shelf/request-context.ts';

export function fleetRetireWorkspace(env: NodeJS.ProcessEnv = process.env) {
  const base = env.FLEET_BASE_URL?.trim() || env.FLEET_URL?.trim();
  if (!base) return undefined;
  return async (projectId: string) => {
    const token = firstServiceToken(env.FLEET_SERVICE_TOKEN_FILE
      ? await readFile(env.FLEET_SERVICE_TOKEN_FILE, 'utf8') : env.FLEET_SERVICE_TOKEN);
    const response = await gameServiceFetch(new URL('/v1/workspaces/retire', base), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ projectId }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error('Fleet could not retire the game workspace.');
  };
}
