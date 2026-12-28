import { expect, it } from 'vitest';
import { workspacePageHref } from './workspacePageRouting';

it('keeps the community=real counts switch when navigating to the game page', () => {
  const next = new URL(workspacePageHref('http://localhost/?community=real', { superAgent: true, superAgentMode: 'game' }), 'http://localhost');
  expect(next.pathname).toBe('/agent');
  expect(next.searchParams.get('mode')).toBe('game');
  expect(next.searchParams.get('community')).toBe('real');
});

it('still drops an Explore community filter that the next page does not use', () => {
  const next = new URL(workspacePageHref('http://localhost/explore?community=3d-motion', { explore: false, superAgent: true, superAgentMode: 'game' }), 'http://localhost');
  expect(next.searchParams.get('community')).toBeNull();
});
