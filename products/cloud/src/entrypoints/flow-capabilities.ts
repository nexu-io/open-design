import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { apiUrl } from '../../shared/api-paths.ts';

// Hosted Studio discovery uses the same-origin Studio proxy. Standalone Studio keeps
// its local capability catalog. This endpoint does not grant cross-origin access.
export const capabilitiesPath = apiUrl('capabilities');
export const landingPromptAgentCapability = 'studio:landing-prompt-agent@1';
const capabilities: readonly string[] = [landingPromptAgentCapability];

export function studioManifest(release: string) {
  if (!/^[a-f0-9]{7,40}$/i.test(release)) throw new Error('Invalid Studio release');
  return { schemaVersion: 1, site: 'studio', release: release.toLowerCase(), capabilities } as const;
}

export async function readStudioManifest(runtimeRoot: string) {
  const data = JSON.parse(await readFile(path.join(runtimeRoot, 'studio/build/flow-capabilities.json'), 'utf8'));
  if (typeof data?.release !== 'string') throw new Error('Missing Studio release');
  const expected = studioManifest(data.release);
  if (data.schemaVersion !== expected.schemaVersion || data.site !== expected.site ||
      JSON.stringify(data.capabilities) !== JSON.stringify(expected.capabilities)) {
    throw new Error('Invalid Studio capabilities');
  }
  return expected;
}

export async function serveStudioManifest(runtimeRoot: string) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    return Response.json(await readStudioManifest(runtimeRoot), { headers });
  } catch {
    return Response.json({ code: 'FLOW_CAPABILITIES_UNAVAILABLE' }, { status: 503, headers });
  }
}
