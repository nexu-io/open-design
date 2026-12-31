import { describe, expect, it } from 'vitest';
import type { AgentInfo } from '../../src/types';
import { agentRunsOpenCodeByok } from '../../src/utils/byokProvider';
import { isVisibleLocalCliAgent } from '../../src/utils/visibleAgents';

function agent(partial: Partial<AgentInfo> & { id: string }): AgentInfo {
  return {
    name: partial.id,
    bin: partial.id,
    models: [],
    modelsSource: 'fallback',
    available: true,
    ...partial,
  } as AgentInfo;
}

describe('agentRunsOpenCodeByok', () => {
  it('treats the built-in agent as BYOK even before the agent list loads', () => {
    expect(agentRunsOpenCodeByok('byok-opencode', undefined)).toBe(true);
    expect(agentRunsOpenCodeByok('byok-opencode', agent({ id: 'byok-opencode', byokProvider: 'opencode' }))).toBe(true);
  });

  it('follows the capability a local profile inherits, not its id', () => {
    const profile = agent({ id: 'team-byok', name: 'Team BYOK', byokProvider: 'opencode' });
    expect(agentRunsOpenCodeByok(profile.id, profile)).toBe(true);
  });

  it('leaves profiles on other runtimes on their own launch path', () => {
    const profile = agent({ id: 'team-opencode', name: 'Team OpenCode' });
    expect(agentRunsOpenCodeByok(profile.id, profile)).toBe(false);
    expect(agentRunsOpenCodeByok('opencode', agent({ id: 'opencode' }))).toBe(false);
    expect(agentRunsOpenCodeByok(null, undefined)).toBe(false);
  });

  it('keeps a BYOK profile visible in the agent picker under its own id', () => {
    // Only the built-in BYOK agent is hidden; it is driven from the API
    // provider settings instead. A named profile is something the user picked.
    expect(isVisibleLocalCliAgent({ id: 'byok-opencode' })).toBe(false);
    expect(isVisibleLocalCliAgent({ id: 'team-byok' })).toBe(true);
  });
});
