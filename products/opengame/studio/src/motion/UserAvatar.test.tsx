// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  resolveUserAvatarFontSize,
  resolveUserAvatarGlyph,
  resolveUserAvatarMesh,
  USER_AVATAR_MESH_PALETTES,
  USER_AVATAR_SELF_GRADIENT,
} from '../../../shared/user-avatar-mesh.ts';
import { UserAvatar } from './UserAvatar';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('UserAvatar', () => {
  it('deterministically resolves curated silk-mesh palettes for peers and client brand green for self', () => {
    const a = resolveUserAvatarMesh('User-QiQi-01');
    const b = resolveUserAvatarMesh('  user-qiqi-01  ');
    expect(a).toEqual(b);
    expect(a.tone).toBe('peer');
    expect(a.paletteIndex).toBeGreaterThanOrEqual(0);
    expect(a.paletteIndex).toBeLessThan(USER_AVATAR_MESH_PALETTES.length);

    const self = resolveUserAvatarMesh('User-QiQi-01', { tone: 'self' });
    expect(self.tone).toBe('self');
    expect(self.paletteName).toBe(USER_AVATAR_SELF_GRADIENT.name);
    expect(self.from).toBe('#87ea5c');
    expect(self.to).toBe('#0d5400');
  });

  it('extracts uppercase Latin and CJK graphemes with optical script classification', () => {
    expect(resolveUserAvatarGlyph('齐雅鑫')).toEqual({ text: '齐', script: 'cjk' });
    expect(resolveUserAvatarGlyph('  alex chen ')).toEqual({ text: 'A', script: 'latin' });
    expect(resolveUserAvatarGlyph('👩🏽‍💻 Lee')).toEqual({ text: '👩🏽‍💻', script: 'latin' });
    expect(resolveUserAvatarFontSize(20, 'cjk')).toBe(10.5);
    expect(resolveUserAvatarFontSize(56, 'cjk')).toBe(25);
  });

  it('renders a silk-mesh SVG orb with an optically centered initial when no avatarUrl is provided', () => {
    act(() => root.render(<UserAvatar seed="齐雅鑫" size={20} />));
    const orb = container.querySelector<HTMLElement>('[data-avatar-kind="silk-mesh"]');
    expect(orb).not.toBeNull();
    expect(orb!.getAttribute('data-avatar-tone')).toBe('peer');
    expect(orb!.querySelector('svg')).not.toBeNull();
    const glyph = orb!.querySelector<HTMLElement>('[data-slot="avatar-fallback"]');
    expect(glyph?.textContent).toBe('齐');
    expect(glyph?.getAttribute('data-script')).toBe('cjk');
    expect(orb!.style.width).toBe('20px');
    expect(orb!.style.height).toBe('20px');
  });

  it('renders the Desktop Client brand-green gradient when tone="self"', () => {
    act(() => root.render(<UserAvatar seed="Eli" tone="self" size={32} />));
    const orb = container.querySelector<HTMLElement>('[data-avatar-kind="silk-mesh"]');
    expect(orb?.getAttribute('data-avatar-tone')).toBe('self');
    expect(orb?.getAttribute('data-avatar-palette')).toBe('client-brand-green');
    const stops = [...(orb?.querySelectorAll('linearGradient stop') ?? [])].map(s => s.getAttribute('stop-color'));
    expect(stops).toEqual(['#87ea5c', '#0d5400']);
    expect(orb?.querySelector('[data-slot="avatar-fallback"]')?.textContent).toBe('E');
  });

  it('renders the real profile photo when src is provided and falls back to silk-mesh + initial on error', () => {
    act(() => root.render(<UserAvatar seed="齐雅鑫" src="https://cdn.example.test/a.png" size={56} />));
    const img = container.querySelector<HTMLImageElement>('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('https://cdn.example.test/a.png');
    expect(container.querySelector('[data-avatar-kind="image"]')).not.toBeNull();

    act(() => {
      img!.dispatchEvent(new Event('error'));
    });

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-avatar-kind="silk-mesh"] svg')).not.toBeNull();
    expect(container.querySelector('[data-slot="avatar-fallback"]')?.textContent).toBe('齐');
  });
});
