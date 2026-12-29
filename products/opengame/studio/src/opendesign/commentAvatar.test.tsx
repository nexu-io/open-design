// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it } from 'vitest';
import { CommentAvatar, CommentAvatarProvider } from '../../../packages/opendesign-studio/src/comments/CommentAvatar';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';

afterEach(cleanupMounted);

it.each([
  [' 林夏 ', '林', 'cjk'],
  ['alex smith', 'A', 'latin'],
  ['👩🏽‍💻 Lee', '👩🏽‍💻', 'latin'],
])('renders a silk-mesh orb with optically centered initial for %s when no photo is available', (authorDisplayName, expected, script) => {
  const host = mountHost(<CommentAvatar author={{ authorMemberId: 'member', authorDisplayName }} />);
  const orb = host.querySelector('[data-slot="avatar"]');
  expect(orb?.getAttribute('data-avatar-kind')).toBe('silk-mesh');
  expect(orb?.querySelector('svg')).not.toBeNull();
  const glyph = orb?.querySelector('[data-slot="avatar-fallback"]');
  expect(glyph?.textContent).toBe(expected);
  expect(glyph?.getAttribute('data-script')).toBe(script);
});

it('matches photos by membership even for identical names, and falls back to silk-mesh + initial on error', () => {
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
  expect(offline.getAttribute('data-avatar-kind')).toBe('silk-mesh');
  expect(offline.textContent).toBe('林');
  act(() => { peer.querySelector('img')!.dispatchEvent(new Event('error')); });
  expect(peer.getAttribute('data-avatar-kind')).toBe('silk-mesh');
  expect(peer.textContent).toBe('林');
  expect(peer.querySelector('img')).toBeNull();
});

it('assigns deterministic curated silk-mesh palettes across distinct peers and client green for self', () => {
  const host = mountHost(
    <CommentAvatarProvider context={{ workspaceMemberId: 'self-1', selfAvatarUrl: null }}>
      <CommentAvatar author={{ authorMemberId: 'self-1', authorDisplayName: '齐雅鑫' }} />
      {['Alice', 'Bob', 'Charlie', 'Diana', 'Ethan'].map(name => (
        <CommentAvatar key={name} author={{ authorMemberId: name, authorDisplayName: name }} />
      ))}
    </CommentAvatarProvider>,
  );
  const [selfAvatar, ...peerAvatars] = [...host.querySelectorAll<HTMLElement>('[data-slot="avatar"]')];
  expect(selfAvatar?.getAttribute('data-avatar-tone')).toBe('self');
  expect(selfAvatar?.getAttribute('data-avatar-palette')).toBe('client-brand-green');
  const palettes = peerAvatars.map(avatar => avatar.getAttribute('data-avatar-palette'));
  expect(palettes.every(p => Boolean(p) && p !== 'client-brand-green')).toBe(true);
  expect(new Set(palettes).size).toBeGreaterThanOrEqual(2);
});
