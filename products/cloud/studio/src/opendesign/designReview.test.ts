// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { SuperAgentChat, SuperAgentMessage } from '../../../shared/super-agent';
import { completedDesignReviews } from './designReview';

function snapshot(state: SuperAgentChat['state'], saved: string[] = [], id = 'turn') {
  const user: SuperAgentMessage = {
    id, role: 'user', text: 'Edit', createdAt: 1, savedDesignProjectIds: saved,
    attachments: ['a', 'b', 'c', 'a'].map(commentId => ({
      id: commentId, title: 'Review', kind: 'browser-annotation',
      annotation: { mode: 'design-comment', projectId: 'p', commentId, pageUrl: '/projects/p' },
    })),
  };
  return { state, id: 'chat', messages: [user] };
}

describe('Design review delivery', () => {
  const running = snapshot('running');
  const saved = snapshot('idle', ['p']);
  it.each(['failed', 'cancelled', 'waiting', 'running'] as const)('does not mark %s turns', state => {
    expect(completedDesignReviews(running, snapshot(state, ['p'])).size).toBe(0);
  });
  it('requires a new version of the annotated project from the same user turn', () => {
    for (const next of [snapshot('idle'), snapshot('idle', ['other']), snapshot('idle', ['p'], 'different'),
      { ...saved, id: 'other' }]) {
      expect(completedDesignReviews(running, next).size).toBe(0);
    }
    expect(completedDesignReviews(null, saved).size).toBe(0);
    expect(completedDesignReviews(saved, saved).size).toBe(0);
  });
  it('deduplicates attached comments for the live editor refresh', () => {
    const batches = completedDesignReviews(running, saved);
    expect([...batches.get('p')!]).toEqual(['a', 'b', 'c']);
  });
});
