import { describe, expect, it } from 'vitest';
import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import type { LocalAgent } from '../../../shared/local-agents';
import { defaultEngineForRuntime, effectiveEngineForRuntime, preferredCloudModel } from './runtimeDefaultEngine';

const agent = (id: string): LocalAgent => ({ id, installed: true, auth: 'signed-in', models: [] } as unknown as LocalAgent);

const bridge = (runnable: string[]): AgentRuntimeInfo => ({
  id: 'bridge-1',
  kind: 'local-bridge',
  name: 'Office Mac',
  status: 'online',
  agents: runnable.map(agent),
  runnableAgentIds: runnable,
});

describe('effectiveEngineForRuntime', () => {
  // The local machine can run Gemini (saved default) but the Bridge machine only has Codex.
  const localAgents = [agent('gemini')];
  const savedDefault = { agent: 'gemini', model: 'default' };

  it('falls back to an Agent the Bridge can run when no default runs there', () => {
    const runtime = bridge(['codex']);
    // The old auto-send gate only looked at this and saw nothing to wait for.
    expect(defaultEngineForRuntime(runtime, localAgents, savedDefault, 'claude')).toBeUndefined();
    // The engine the runtime effect switches to, which the auto-send gate now waits for.
    expect(effectiveEngineForRuntime(runtime, 'gemini', localAgents, savedDefault, 'claude', false)).toBe('codex');
  });

  it('keeps an engine the Bridge can run and applies the same fallback after a manual pick', () => {
    expect(effectiveEngineForRuntime(bridge(['codex', 'gemini']), 'gemini', localAgents, savedDefault, null, true)).toBe('gemini');
    expect(effectiveEngineForRuntime(bridge(['codex']), 'gemini', localAgents, savedDefault, null, true)).toBe('codex');
  });

  it('prefers the launching app\'s Agent when the Bridge runs it', () => {
    expect(effectiveEngineForRuntime(bridge(['codex', 'claude']), 'gemini', localAgents, savedDefault, 'claude', false)).toBe('claude');
  });
});

describe('preferredCloudModel', () => {
  const pilot = (models: { id: string; default?: boolean }[]): AgentRuntimeInfo => ({
    id: 'pilot',
    kind: 'hosted',
    name: 'Cloud',
    status: 'online',
    agents: [{ id: 'pilot', installed: true, auth: 'signed-in', models } as unknown as LocalAgent],
    runnableAgentIds: ['pilot'],
  } as AgentRuntimeInfo);
  const runtime = pilot([{ id: 'vela/a' }, { id: 'vela/flash', default: true }, { id: 'vela/b' }]);

  it('restores the last pick while the runtime still lists it', () => {
    expect(preferredCloudModel(runtime, 'pilot', 'vela/b')).toBe('vela/b');
  });

  it('follows the Pilot default even when deepseek-v4.1-flash-1214 is also listed and preserves explicit user choices', () => {
    const target = 'deepseek-v4.1-flash-1214';
    for (const id of [target, `deepseek/${target}`]) {
      const catalog = pilot([{ id: 'vela/flash', default: true }, { id: `${id}-eco` }, { id }]);
      expect(preferredCloudModel(catalog, 'pilot', null)).toBe('vela/flash');
      expect(preferredCloudModel(catalog, 'pilot', 'retired')).toBe('vela/flash');
      expect(preferredCloudModel(catalog, 'pilot', id)).toBe(id);
    }
  });

  it('uses the Pilot default for a new user or a model that is no longer listed', () => {
    expect(preferredCloudModel(runtime, 'pilot', null)).toBe('vela/flash');
    expect(preferredCloudModel(runtime, 'pilot', undefined)).toBe('vela/flash');
    expect(preferredCloudModel(runtime, 'pilot', 'vela/retired')).toBe('vela/flash');
  });

  it('returns nothing when the engine has no models', () => {
    expect(preferredCloudModel(runtime, 'codex', 'vela/b')).toBeUndefined();
  });
});
