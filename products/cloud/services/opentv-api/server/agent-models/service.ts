import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import os from 'node:os';
import { AGENT_MODELS_ENABLED_BY_DEFAULT } from '../../../../packages/opentv-shared/feature-flags.ts';
import { ADAPTERS } from './adapters/index.ts';
import { decode, permissionNotes, readBytes } from './engine/io.ts';
import { locked, Transaction, type Agents } from './engine/transaction.ts';
import * as engine from './engine/index.ts';
import { SwitchError } from './error.ts';
import { createLink } from './link.ts';
import type {
  AgentAdapter, AgentContext, AgentId, AgentModelsStatus, AgentStatus, PreviewResult, RestoreResult,
} from './types.ts';

export function createAgentService({
  home = process.env.HOME || process.env.USERPROFILE || os.homedir(),
  adapters = ADAPTERS,
  link = createLink(),
  now = Date.now,
} = {}) {
  const enabled = process.env.OPENTV_AGENT_MODELS === undefined
    ? AGENT_MODELS_ENABLED_BY_DEFAULT : process.env.OPENTV_AGENT_MODELS === '1';
  const ctx: AgentContext = {
    home,
    platform: process.platform as AgentContext['platform'],
    env: process.env,
    async readText(file) {
      const bytes = await readBytes(file);
      return bytes === null ? null : decode(bytes).replace(/^\uFEFF/, '');
    },
    exists: file => access(file).then(() => true, () => false),
  };
  const previews = new Map<string, { agent: AgentId; model: string; signature: string; expires: number }>();

  function find(id: AgentId) {
    const adapter = adapters.find(item => item.id === id);
    if (!adapter) throw new SwitchError('unsupported');
    return adapter;
  }

  async function statusFor(adapter: AgentAdapter, agents: Agents, issue?: string): Promise<AgentStatus> {
    const { id, displayName, restartHint } = adapter;
    const { installed, version, unsupportedReason, notes } = await adapter.detect(ctx).catch(error => ({
      installed: true, version: undefined, notes: [],
      unsupportedReason: error instanceof SwitchError ? error.message : 'Could not inspect agent configuration.',
    }));
    const saved = agents[id];
    // Detection controls new switches. Existing changes remain restorable even after uninstall.
    let state: AgentStatus['state'];
    if (saved) state = await engine.drifted(saved.files) ? 'drifted' : 'switched';
    else if (!installed) state = 'not-installed';
    else if (unsupportedReason) state = 'unsupported';
    else state = issue ? 'drifted' : 'original';
    return {
      id, displayName, restartHint, installed, version, state,
      model: installed && !unsupportedReason ? saved?.model : undefined,
      notes: [...notes, ...(unsupportedReason ? [unsupportedReason] : []), ...(issue ? [issue] : []), ...permissionNotes(home)],
    };
  }

  async function statuses(list = adapters, onlyManaged = false) {
    try {
      const { agents, invalid } = await locked(home, async (tx, agents) => ({ agents, invalid: tx.invalid }), 'status');
      const target = onlyManaged
        ? list.filter((a) => Boolean(agents[a.id]) || Object.hasOwn(invalid, a.id))
        : list;
      if (target.length === 0) return [];
      return Promise.all(target.map(a => statusFor(a, agents,
        Object.hasOwn(invalid, a.id) ? new SwitchError('invalid_state').message : undefined)));
    } catch (error) {
      const issue = error instanceof SwitchError ? error.message : 'Could not read agent configuration state.';
      return Promise.all(list.map(a => statusFor(a, {}, issue)));
    }
  }

  async function prepare(agent: AgentId, model: string) {
    const adapter = find(agent);
    const { models, apiKey, linkBaseUrl } = await link.load(agent);
    if (!models.some(m => m.id === model)) throw new SwitchError('unsupported');
    const target = { apiKey, linkBaseUrl, model, models: models.map(m => m.id) };
    const plan = async () => {
      const info = await adapter.detect(ctx);
      if (!info.installed || info.unsupportedReason) throw new SwitchError('unsupported');
      return adapter.planEnable(ctx, target);
    };
    return { plan, adapter, target };
  }

  return {
    enabled,
    async recover() {
      if (await ctx.exists(new Transaction(home).state)) await locked(home, async () => undefined);
    },
    async status(): Promise<AgentModelsStatus> {
      const account = await link.profile();
      return { enabled, signedIn: !!account, keyReady: !!account?.runtimeKey, agents: await statuses(adapters, !enabled) };
    },
    async models(agent: AgentId) {
      find(agent);
      return { models: (await link.load(agent)).models };
    },
    async preview(agent: AgentId, model: string): Promise<PreviewResult> {
      const { plan, target } = await prepare(agent, model);
      const { files, signature } = await engine.preview(home, agent, plan, target.apiKey);
      const previewId = randomUUID();
      for (const [id, saved] of previews) if (saved.expires <= now()) previews.delete(id);
      if (previews.size >= 128) previews.delete(previews.keys().next().value!);
      previews.set(previewId, { agent, model, signature, expires: now() + 120_000 });
      return { previewId, files, warnings: permissionNotes(home) };
    },
    async enable(agent: AgentId, model: string, previewId: string) {
      const saved = previews.get(previewId);
      previews.delete(previewId);
      if (!saved || saved.agent !== agent || saved.model !== model || saved.expires <= now()) {
        throw new SwitchError('preview_expired');
      }
      const { plan, adapter, target } = await prepare(agent, model);
      await engine.enable(home, agent, model, plan, target.apiKey, saved.signature,
        async () => (await adapter.verify(ctx, target)).ok);
      return (await statuses([adapter]))[0];
    },
    async restore(agent: AgentId | 'all'): Promise<RestoreResult> {
      const conflicts = await engine.restore(home, agent);
      return { conflicts, agents: await statuses() };
    },
  };
}
