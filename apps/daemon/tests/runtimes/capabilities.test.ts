import { describe, expect, it } from 'vitest';

import { mergeRuntimeCapabilities } from '../../src/runtimes/capabilities.js';

describe('mergeRuntimeCapabilities', () => {
  it('returns null when neither source knows anything', () => {
    expect(mergeRuntimeCapabilities({}, null)).toBeNull();
  });

  it('keeps version-derived defaults when the help probe failed', () => {
    // `probeCapabilities` returns null on a timeout. The adapter must still know
    // which major version's contract to emit.
    expect(
      mergeRuntimeCapabilities({ openCodeV2: true, standalone: true }, null),
    ).toEqual({ openCodeV2: true, standalone: true });
  });

  it('does not let an empty probe erase the version contract', () => {
    // Regression: a failed `--help` read used to resolve to `{}`, which is
    // truthy and was cached as "this CLI advertises nothing", silently
    // downgrading every capability to false.
    expect(
      mergeRuntimeCapabilities({ openCodeV2: true, standalone: true }, {}),
    ).toEqual({ openCodeV2: true, standalone: true });
  });

  it('lets an observed flag override the version default for that flag only', () => {
    expect(
      mergeRuntimeCapabilities(
        { openCodeV2: true, standalone: true, autoApprove: true },
        { autoApprove: false },
      ),
    ).toEqual({ openCodeV2: true, standalone: true, autoApprove: false });
  });

  it('uses the probe alone when the version is unknown', () => {
    expect(
      mergeRuntimeCapabilities({}, { skipPermissions: true }),
    ).toEqual({ skipPermissions: true });
  });
});
