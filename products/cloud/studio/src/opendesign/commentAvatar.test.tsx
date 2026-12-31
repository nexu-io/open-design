// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it } from 'vitest';
import { CommentAvatar, CommentAvatarProvider } from '../../../packages/opendesign-studio/src/comments/CommentAvatar';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';

afterEach(cleanupMounted);

it.each([
  [' 林夏 ', '林'],
  ['alex smith', 'A'],
  ['👩🏽‍💻 Lee', '👩🏽‍💻'],
])('uses one initial for %s when no photo is available', (authorDisplayName, expected) => {
  const host = mountHost(<CommentAvatar author={{ authorMemberId: 'member', authorDisplayName }} />);
  expect(host.textContent).toBe(expected);
});

it('matches photos by membership even for identical names, and falls back on image failure', () => {
  const host = mountHost(
    <CommentAvatarProvider context={{ workspaceMemberId: 'self', selfAvatarUrl: '/me.jpg' }}
      viewers={[{ memberId: 'peer', avatarUrl: '/peer.jpg' }]}>
      <CommentAvatar author={{ authorMemberId: 'self', authorDisplayName: '林夏' }} />
      <CommentAvatar author={{ authorMemberId: 'peer', authorDisplayName: '林夏' }} />
      <CommentAvatar author={{ authorMemberId: 'offline', authorDisplayName: '林夏' }} />
    </CommentAvatarProvider>,
  );
  const [self, peer, offline] = host.querySelectorAll('[data-slot="avatar"]');
  expect(self.querySelector('img')?.getAttribute('src')).toBe('/me.jpg');
  expect(peer.querySelector('img')?.getAttribute('src')).toBe('/peer.jpg');
  expect(offline.textContent).toBe('林');
  act(() => { peer.querySelector('img')!.dispatchEvent(new Event('error')); });
  expect(peer.textContent).toBe('林');
  expect(peer.querySelector('img')).toBeNull();
});

it('redistributes blue comment avatars without changing the other four colors', () => {
  const host = mountHost(<>{['A', 'B', 'C', 'D', 'E'].map(id => (
    <CommentAvatar key={id} author={{ authorMemberId: id, authorDisplayName: id }} />
  ))}</>);
  const colors = [...host.querySelectorAll<HTMLElement>('[data-slot="avatar"]')]
    .map(avatar => avatar.style.backgroundColor);
  const expected = ['selected', 'success', 'warning', 'danger'].map(name => `var(--motion-${name})`);
  expect([colors[0], ...colors.slice(2)]).toEqual(expected);
  expect(expected).toContain(colors[1]);
});
