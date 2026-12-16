// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mergeVelaModels,
  resetVelaMediaModelsCacheForTests,
  useVelaMediaModels,
} from '../../src/media/vela-models';
import { IMAGE_MODELS, VIDEO_MODELS } from '../../src/media/models';

function Harness({
  workspaceId,
  accountKey,
}: {
  workspaceId?: string;
  accountKey?: string | number;
}) {
  const models = useVelaMediaModels({ workspaceId, accountKey });
  return (
    <div data-testid="vela-state">
      {models ? models.video.map((m) => m.id).join(',') : 'null'}
    </div>
  );
}

describe('vela-models', () => {
  beforeEach(() => {
    resetVelaMediaModelsCacheForTests();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('replaces static vela seeds when live list is provided (including empty list) and keeps seeds on null', () => {
    const fallback = mergeVelaModels(IMAGE_MODELS, null);
    expect(fallback).toBe(IMAGE_MODELS);

    const replaced = mergeVelaModels(VIDEO_MODELS, [
      {
        id: 'vela/magi-2',
        label: 'Magi-2 (Cloud)',
        hint: 'Cloud',
        provider: 'vela',
        caps: ['t2v', 'i2v'],
      },
    ]);
    expect(replaced.filter((m) => m.provider === 'vela').map((m) => m.id)).toEqual(['vela/magi-2']);
    expect(replaced.some((m) => m.provider === 'volcengine')).toBe(true);

    const emptyVela = mergeVelaModels(VIDEO_MODELS, []);
    expect(emptyVela.some((m) => m.provider === 'vela')).toBe(false);
    expect(emptyVela.some((m) => m.provider === 'volcengine')).toBe(true);
  });

  it('fetches live models, refreshes when workspaceId or accountKey changes, and falls back to null on failure', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('workspaceId=ws-2')) {
        return new Response(
          JSON.stringify({
            ok: true,
            image: [],
            video: [
              { id: 'vela/magi-2', label: 'Magi-2 (Cloud)', hint: 'Cloud', provider: 'vela', caps: ['t2v'] },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('workspaceId=ws-fail')) {
        return new Response(JSON.stringify({ ok: false }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          image: [],
          video: [
            {
              id: 'vela/doubao-seedance-2-0-260128',
              label: 'seedance-2.0 (Cloud)',
              hint: 'Cloud',
              provider: 'vela',
              caps: ['t2v', 'i2v'],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(<Harness workspaceId="ws-1" accountKey={1} />);
    await waitFor(() => {
      expect(screen.getByTestId('vela-state').textContent).toBe('vela/doubao-seedance-2-0-260128');
    });

    await act(async () => {
      rerender(<Harness workspaceId="ws-2" accountKey={1} />);
    });
    await waitFor(() => {
      expect(screen.getByTestId('vela-state').textContent).toBe('vela/magi-2');
    });

    await act(async () => {
      rerender(<Harness workspaceId="ws-2" accountKey={2} />);
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    await act(async () => {
      rerender(<Harness workspaceId="ws-fail" accountKey={2} />);
    });
    await waitFor(() => {
      expect(screen.getByTestId('vela-state').textContent).toBe('null');
    });
  });
});
