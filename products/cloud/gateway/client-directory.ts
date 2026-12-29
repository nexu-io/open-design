/**
 * Folders on this server that the client names (OPEND-6094).
 *
 * A conversation's working directory and the root of a file search are folders the browser asks
 * the server to read. That only makes sense where the server is the user's own computer. In the
 * cloud the server is shared, so a named folder is refused instead of being read, and one saved
 * earlier is ignored. This is the only place that rule lives.
 */
import { runtimeEnv } from '../shared/runtime-env.ts';

export const CLIENT_DIRECTORY_REFUSED = 'Choosing a folder on the server is not available in the cloud';

/** Whether folders named by the client, including ones saved earlier, may be read on this server. */
export function clientDirectoriesAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return runtimeEnv.with(env).deploymentMode() !== 'cloud';
}

/**
 * The folder a client named, trimmed; an empty string when none was given.
 * Throws where the server does not read folders for its clients.
 */
export function clientDirectory(value: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const directory = typeof value === 'string' ? value.trim() : '';
  if (directory && !clientDirectoriesAllowed(env)) throw new Error(CLIENT_DIRECTORY_REFUSED);
  return directory;
}
