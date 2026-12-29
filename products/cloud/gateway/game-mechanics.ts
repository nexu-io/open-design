import { realpath } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { MechanicAvailability, MechanicMetadata, MechanicReport, MechanicVerifyInput } from '../shared/game-mechanic-contract.ts';

const mechanicsRoot = new URL('../templates/mechanics/', import.meta.url);
const mechanicIdPattern = /^[a-z0-9][a-z0-9_-]{0,31}$/;

type MechanicPackage = {
  metadata: MechanicMetadata;
  verifyWithParams: (params: MechanicVerifyInput['params'], options: { simulateBroken?: boolean }) => MechanicReport;
};

async function loadMechanic(templateId: string | null | undefined): Promise<MechanicPackage | null> {
  if (!templateId || mechanicIdPattern.exec(templateId)?.[0] !== templateId) return null;
  const relative = `${templateId}/scripts/resolve.mjs`;
  try {
    const root = pathToFileURL(await realpath(fileURLToPath(mechanicsRoot)) + '/');
    const entry = new URL(relative, root);
    // Only import installed mechanic scripts. A symlink must never redirect this load.
    if (await realpath(fileURLToPath(entry)) !== fileURLToPath(entry)) return null;
    // The installed package reads SKILL.md, settings and replay fixtures using its own directory.
    const mechanic: MechanicPackage = await import(/* @vite-ignore */ entry.href);
    if (mechanic.metadata.mechanicId !== templateId) throw new Error('Mechanic package ID does not match its directory');
    return mechanic;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function getGameMechanic(templateId: string | null | undefined): Promise<MechanicAvailability<MechanicMetadata>> {
  const mechanic = await loadMechanic(templateId);
  return mechanic ? { available: true, ...mechanic.metadata } : { available: false };
}

export async function verifyGameMechanic(templateId: string | null | undefined, { params, simulateBroken }: MechanicVerifyInput = {}): Promise<MechanicAvailability<MechanicReport>> {
  const mechanic = await loadMechanic(templateId);
  return mechanic ? { available: true, ...mechanic.verifyWithParams(params, { simulateBroken }) } : { available: false };
}
