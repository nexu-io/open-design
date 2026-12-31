import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listCodexPets, readCodexPetSpritesheet } from '../src/codex-pets.js';

let root: string;
let bundledRoot: string;

function writePet(petsRoot: string, folder: string, sheet?: string): void {
  const dir = path.join(petsRoot, folder);
  mkdirSync(dir, { recursive: true });
  if (sheet) writeFileSync(path.join(dir, sheet), folder);
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'od-codex-pets-'));
  bundledRoot = path.join(root, 'bundled');
  mkdirSync(bundledRoot);
  vi.stubEnv('CODEX_HOME', path.join(root, 'codex'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('codex pet spritesheet lookup', () => {
  it('serves the spritesheet of every listed pet, including folders whose name is not a valid id', async () => {
    const userRoot = path.join(root, 'codex', 'pets');
    writePet(userRoot, 'plain-pet', 'spritesheet.webp');
    writePet(userRoot, 'My Pet', 'spritesheet.png');
    writePet(userRoot, '_draft (v2)', 'spritesheet.gif');

    const { pets } = await listCodexPets({ bundledRoot });
    expect(pets.map((pet) => pet.id).sort()).toEqual(['MyPet', 'draftv2', 'plain-pet']);

    const sheets = await Promise.all(
      pets.map((pet) => readCodexPetSpritesheet(pet.id, { bundledRoot })),
    );
    expect(sheets.map((sheet) => sheet?.ext)).toEqual(pets.map((pet) => pet.spritesheetExt));
  });

  it('serves the same folder the list describes when two folder names share an id', async () => {
    const userRoot = path.join(root, 'codex', 'pets');
    writePet(userRoot, 'My Pet', 'spritesheet.png');
    writePet(userRoot, 'MyPet', 'spritesheet.webp');

    const { pets } = await listCodexPets({ bundledRoot });
    expect(pets).toHaveLength(1);
    const sheet = await readCodexPetSpritesheet('MyPet', { bundledRoot });
    expect(sheet?.ext).toBe(pets[0]?.spritesheetExt);
  });

  it('prefers the user copy and falls back to the bundled pet when the user folder has no sheet', async () => {
    const userRoot = path.join(root, 'codex', 'pets');
    writePet(userRoot, 'shadowed', 'spritesheet.png');
    writePet(bundledRoot, 'shadowed', 'spritesheet.webp');
    writePet(userRoot, 'empty');
    writePet(bundledRoot, 'empty', 'spritesheet.webp');

    const shadowed = await readCodexPetSpritesheet('shadowed', { bundledRoot });
    const empty = await readCodexPetSpritesheet('empty', { bundledRoot });
    expect(shadowed?.absPath).toBe(path.join(userRoot, 'shadowed', 'spritesheet.png'));
    expect(empty?.absPath).toBe(path.join(bundledRoot, 'empty', 'spritesheet.webp'));
  });

  it('returns null for unknown and path-escaping ids', async () => {
    const userRoot = path.join(root, 'codex', 'pets');
    writePet(userRoot, 'plain-pet', 'spritesheet.webp');
    // Where `../outside` lands when it is joined to the pets root.
    writePet(path.dirname(userRoot), 'outside', 'spritesheet.webp');
    expect(await readCodexPetSpritesheet('missing', { bundledRoot })).toBeNull();
    expect(await readCodexPetSpritesheet('../outside', { bundledRoot })).toBeNull();
  });
});
