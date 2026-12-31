import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { agentCliEnvForAgent } from '../../src/app-config.js';
import {
  executableAgentId,
  runtimeBaseAgentId,
  spawnEnvAgentId,
} from '../../src/runtimes/base-agent.js';
import { detectAgents } from '../../src/runtimes/detection.js';
import { AGENT_DEFS, getAgentDef } from '../../src/runtimes/registry.js';
import type { RuntimeAgentDef } from '../../src/runtimes/types.js';

function profileOf(baseId: string, id: string, ownBin = false): RuntimeAgentDef {
  const base = getAgentDef(baseId);
  if (!base) throw new Error(`missing base ${baseId}`);
  return {
    ...base,
    id,
    name: id,
    baseAgentId: base.id,
    ...(ownBin ? { bin: `${id}-bin` } : { inheritsBaseExecutable: true }),
  };
}

describe('local profile launch identity', () => {
  it('launches shipped agents under their own id', () => {
    const claude = getAgentDef('claude')!;
    expect(runtimeBaseAgentId(claude)).toBe('claude');
    expect(executableAgentId(claude)).toBe('claude');
    expect(spawnEnvAgentId(claude)).toBe('claude');
    expect(spawnEnvAgentId(getAgentDef('amr')!)).toBe('amr');
  });

  it('gives a profile its base runtime spawn env, except for AMR', () => {
    expect(spawnEnvAgentId(profileOf('claude', 'team-claude'))).toBe('claude');
    expect(spawnEnvAgentId(profileOf('codex', 'team-codex'))).toBe('codex');
    expect(spawnEnvAgentId(profileOf('byok-opencode', 'team-byok'))).toBe('byok-opencode');
    // An AMR-based profile would only get the env half of an AMR run.
    expect(spawnEnvAgentId(profileOf('amr', 'team-amr'))).toBe('team-amr');
  });

  it('shares the base executable only when the profile has no bin of its own', () => {
    expect(executableAgentId(profileOf('byok-opencode', 'team-byok'))).toBe('byok-opencode');
    expect(executableAgentId(profileOf('byok-opencode', 'team-byok-own', true))).toBe('team-byok-own');
  });
});

describe('Settings env for local profiles', () => {
  const prefs = {
    opencode: { OPENCODE_BIN: '/opt/opencode/bin/opencode' },
    'team-own': { OPENCODE_BIN: '/opt/team/opencode' },
  };

  it('falls back to the runtime the profile shares its executable with', () => {
    expect(agentCliEnvForAgent(prefs, 'team-byok', 'byok-opencode')).toEqual({
      OPENCODE_BIN: '/opt/opencode/bin/opencode',
    });
  });

  it('prefers the profile entry and needs an explicit fallback', () => {
    expect(agentCliEnvForAgent(prefs, 'team-own', 'byok-opencode')).toEqual({
      OPENCODE_BIN: '/opt/team/opencode',
    });
    expect(agentCliEnvForAgent(prefs, 'team-byok')).toEqual({});
  });

  it('detects a profile with the Settings env of its base runtime', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'od-profile-settings-env-'));
    const fakeBin = join(dir, 'opencode-from-settings');
    writeFileSync(fakeBin, '#!/bin/sh\necho 1.0.0\n');
    chmodSync(fakeBin, 0o755);
    const profile = profileOf('byok-opencode', 'team-byok-detect');
    AGENT_DEFS.push(profile);
    try {
      const agents = await detectAgents({ opencode: { OPENCODE_BIN: fakeBin } });
      const detected = agents.find((agent) => agent.id === 'team-byok-detect');
      expect(detected?.path).toBe(fakeBin);
    } finally {
      AGENT_DEFS.splice(AGENT_DEFS.indexOf(profile), 1);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
