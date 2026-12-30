import assert from 'node:assert/strict';
import { workflowEntryGuide, templateDiscoveryGuide, skillDiscoveryGuide } from './workflow-entry.js';
import { readFileSync } from 'node:fs';

const profiles: Record<string, { tools: string[] | null; instructions: string | null }> = JSON.parse(readFileSync(new URL('./mcp-profiles.json', import.meta.url), 'utf8'));
export const releaseProfile: string = JSON.parse(readFileSync(new URL('./mcp-release.json', import.meta.url), 'utf8')).profile;

const allowedExtensionsByProfile: Record<string, readonly string[]> = {
  phase1: ['openmotion_show_template_recommendations', 'openmotion_show_video'],
  opendesign: ['opendesign_show_templates', 'opendesign_show_video', 'opendesign_automation'],
};

/** The packaged profile controls discovery and dispatch, not the internal business handlers. */
export function createToolRegistry<T extends { name: string }, E extends { name: string } = never>(implementations: readonly T[], profile = releaseProfile, extensions: readonly E[] = []) {
  assert(typeof profile === 'string' && Object.hasOwn(profiles, profile), `Unknown MCP release profile: ${profile}`);
  const definition = profiles[profile];
  const phaseOne = profile === 'phase1' || profile === 'phase1-cloud';
  const byName = new Map(implementations.map(tool => [tool.name, tool]));
  assert.equal(byName.size, implementations.length, 'Duplicate MCP implementation names');
  const names = definition.tools ?? implementations.map(tool => tool.name);
  assert(Array.isArray(names) && names.every(name => typeof name === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(name)), 'Invalid MCP registration list');
  assert.equal(new Set(names).size, names.length, 'Duplicate MCP public names');
  const missing = names.filter(name => !byName.has(name));
  assert.equal(missing.length, 0, `MCP_PROFILE_INCOMPLETE (${profile}): missing registrations: ${missing.join(', ')}. Existing names are not equivalent adapters; no partial phase-one package was produced.`);
  const extensionNames = extensions.map(tool => tool.name);
  const allowedExtensions = allowedExtensionsByProfile[phaseOne ? 'phase1' : profile] ?? [];
  assert(extensions.length === 0 || allowedExtensions.length > 0, 'MCP extensions require the phase-one or opendesign profile');
  assert(extensionNames.every(name => allowedExtensions.includes(name) || (profile === 'phase1-cloud' && ['openmotion_game_wechat', 'openmotion_game_customize', 'opendesign_publish'].includes(name))), 'Unknown MCP optional extension');
  assert.equal(new Set(extensionNames).size, extensionNames.length, 'Duplicate MCP optional extensions');
  assert(extensionNames.every(name => !byName.has(name)), 'MCP optional extension shadows an implementation');
  return { profile, tools: [...names.map(name => byName.get(name)!), ...extensions] as (T | E)[], instructions: definition.instructions == null ? null : workflowEntryGuide + ' ' + (phaseOne ? templateDiscoveryGuide + ' ' + skillDiscoveryGuide + ' ' : '') + definition.instructions };
}
