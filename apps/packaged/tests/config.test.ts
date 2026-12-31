import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  PACKAGED_NAMESPACE_BASE_ROOT_ENV,
  resolveLinuxUserDataRoot,
  resolvePackagedAmrProfile,
  resolvePackagedNamespaceBaseRoot,
} from '../src/config.js';

describe('resolvePackagedNamespaceBaseRoot', () => {
  it('lets a historical handoff preserve the already-resolved namespace base root', () => {
    const inheritedRoot = join('C:', 'tools-pack', 'runtime', 'namespaces');
    const bakedRoot = join('C:', 'Users', 'Nexu', 'AppData', 'Roaming', 'Open Design', 'namespaces');

    expect(resolvePackagedNamespaceBaseRoot(bakedRoot, join('C:', 'fallback'), {
      [PACKAGED_NAMESPACE_BASE_ROOT_ENV]: inheritedRoot,
    })).toBe(resolve(inheritedRoot));
  });

  it('falls back to the payload config and then Electron userData', () => {
    const bakedRoot = join('C:', 'packaged', 'namespaces');
    const userDataRoot = join('C:', 'user-data');

    expect(resolvePackagedNamespaceBaseRoot(bakedRoot, userDataRoot, {})).toBe(resolve(bakedRoot));
    expect(resolvePackagedNamespaceBaseRoot(undefined, userDataRoot, {})).toBe(
      join(userDataRoot, 'namespaces'),
    );
  });
});

// Expected values were read from `app.getPath('userData')` of Electron 41.3.0 on Linux.
describe('resolveLinuxUserDataRoot', () => {
  it.each([
    ['HOME only', { HOME: '/home/u' }, '/home/u/.config/Open Design'],
    ['a trailing slash in HOME', { HOME: '/home/u/' }, '/home/u/.config/Open Design'],
    ['XDG_CONFIG_HOME', { HOME: '/home/u', XDG_CONFIG_HOME: '/cfg' }, '/cfg/Open Design'],
    ['an empty XDG_CONFIG_HOME', { HOME: '/home/u', XDG_CONFIG_HOME: '' }, '/home/u/.config/Open Design'],
    ['a relative XDG_CONFIG_HOME', { HOME: '/home/u', XDG_CONFIG_HOME: 'cfg' }, 'cfg/Open Design'],
  ])('matches Electron for %s', (_name, env, expected) => {
    expect(resolveLinuxUserDataRoot('Open Design', env)).toBe(expected);
  });
});

describe('resolvePackagedAmrProfile', () => {
  it('accepts a whitespace-trimmed test profile', () => {
    expect(resolvePackagedAmrProfile(' test ')).toBe('test');
  });

  it('maps empty values to null', () => {
    expect(resolvePackagedAmrProfile(undefined)).toBeNull();
    expect(resolvePackagedAmrProfile('   ')).toBeNull();
  });

  it('rejects unsupported and retired profiles', () => {
    expect(() => resolvePackagedAmrProfile('staging')).toThrow(
      'unsupported packaged AMR profile; expected prod, test, or local: staging',
    );
    expect(() => resolvePackagedAmrProfile('feature-test')).toThrow(
      'unsupported packaged AMR profile; expected prod, test, or local: feature-test',
    );
  });
});
