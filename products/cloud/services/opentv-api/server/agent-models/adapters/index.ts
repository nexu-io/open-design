import type { AgentAdapter } from '../types.ts';
import { codexAdapter } from './codex.ts';
import { claudeAdapter } from './claude.ts';
import { antigravityAdapter } from './antigravity.ts';
import { opencodeAdapter } from './opencode.ts';
import { hermesAdapter } from './hermes.ts';

export const ADAPTERS: AgentAdapter[] = [codexAdapter, claudeAdapter, antigravityAdapter, opencodeAdapter, hermesAdapter];
