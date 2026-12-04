import { describe, expect, it } from 'vitest';

import { byokOpenCodeAgentDef } from '../../src/runtimes/defs/byok-opencode.js';
import { opencodeAgentDef } from '../../src/runtimes/defs/opencode.js';
import type { RuntimeAgentDef } from '../../src/runtimes/types.js';
import {
  __forTestHasCompleteByokOpenCodeConfig,
  __forTestWithoutSensitiveRunInput,
} from '../../src/routes/runs.js';

describe('BYOK run input boundary', () => {
  it('accepts a complete run-scoped Local BYOK provider', () => {
    expect(__forTestHasCompleteByokOpenCodeConfig({
      agentId: 'byok-opencode',
      model: 'gpt-5.4-mini',
      byokProvider: {
        protocol: 'openai',
        apiKey: 'local-only-secret',
        baseUrl: 'https://api.openai.com/v1',
      },
    })).toBe(true);
  });

  it('rejects a BYOK run without a run-scoped provider', () => {
    expect(__forTestHasCompleteByokOpenCodeConfig({
      agentId: 'byok-opencode',
    })).toBe(false);
  });

  it('accepts a keyless run-scoped provider when the protocol permits it', () => {
    expect(__forTestHasCompleteByokOpenCodeConfig({
      agentId: 'byok-opencode',
      model: 'local-model',
      byokProvider: {
        protocol: 'openai',
        baseUrl: 'http://127.0.0.1:1234/v1',
        requiresApiKey: false,
      },
    })).toBe(true);
  });

  describe('local profiles', () => {
    const defs = new Map<string, RuntimeAgentDef>([
      ['team-byok', { ...byokOpenCodeAgentDef, id: 'team-byok', baseAgentId: 'byok-opencode' }],
      ['team-opencode', { ...opencodeAgentDef, id: 'team-opencode', baseAgentId: 'opencode' }],
    ]);
    const getAgentDef = (id: string) => defs.get(id) ?? null;

    it('requires a provider for a profile that inherits the BYOK capability', () => {
      expect(__forTestHasCompleteByokOpenCodeConfig(
        { agentId: 'team-byok', model: 'example-model' },
        getAgentDef,
      )).toBe(false);
      expect(__forTestHasCompleteByokOpenCodeConfig(
        {
          agentId: 'team-byok',
          model: 'example-model',
          byokProvider: {
            protocol: 'openai',
            apiKey: 'local-only-secret',
            baseUrl: 'https://llm.example.test/v1',
          },
        },
        getAgentDef,
      )).toBe(true);
    });

    it('does not require a provider for a profile on another runtime', () => {
      expect(__forTestHasCompleteByokOpenCodeConfig(
        { agentId: 'team-opencode', model: 'example-model' },
        getAgentDef,
      )).toBe(true);
    });
  });

  it('removes credential-bearing and server-owned fields before persistence', () => {
    const sanitized = __forTestWithoutSensitiveRunInput({
      agentId: 'byok-opencode',
      byokProfileId: 'byok-openrouter',
      byokProvider: { apiKey: 'nested-secret' },
      apiKey: 'top-level-secret',
      rechargeResumeCapability: 'capability-secret',
      workspaceScope: {
        schemaVersion: 1,
        projectId: 'forged-project',
        workspaceId: 'forged-workspace',
        workspaceMemberId: 'forged-member',
        source: 'persisted_project_binding',
      },
      message: 'Create a site',
    });

    expect(sanitized).toEqual({
      agentId: 'byok-opencode',
      message: 'Create a site',
    });
    expect(JSON.stringify(sanitized)).not.toContain('secret');
  });
});
