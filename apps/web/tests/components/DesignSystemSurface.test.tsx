// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesignSystemSurface } from '../../src/components/plugins-home/cards/DesignSystemSurface';
import type { DesignPreviewSpec } from '../../src/components/plugins-home/preview';
import { workspaceContextFixture } from '../helpers/workspace-context';

vi.mock('../../src/utils/visualStability', () => ({ isVisualStabilityMode: () => true }));

const preview: DesignPreviewSpec = {
  kind: 'design', brand: 'Bento', designSystemId: 'user:bento', swatches: ['red', 'blue', 'black'],
  workspaceContext: workspaceContextFixture({ workspaceId: 'team-a', workspaceMemberId: 'member-a' }),
};
const entry = '/api/design-systems/user%3Abento/showcase?workspaceId=team-a&workspaceMemberId=member-a';
const files = '/api/design-systems/user%3Abento/static/previews/scope-a/files';

function packagedResponse(url: string, location?: string) {
  const response = new Response(null, { headers: location ? { 'Content-Location': location } : {} });
  Object.defineProperty(response, 'url', { value: `od://app${url}` });
  return response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('design-system card previews', () => {
  it('keeps native browser navigation lazy without a metadata request', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<DesignSystemSurface preview={preview} inView />);
    const frame = screen.getByTitle('Bento showcase preview');
    expect(frame.getAttribute('src')).toBe(entry);
    expect(frame.getAttribute('loading')).toBe('lazy');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('loads the scoped kit directly when od://app hides the upstream redirect', async () => {
    vi.stubGlobal('location', new URL('od://app/'));
    const fetch = vi.fn(async () => packagedResponse(entry, `${files}/system/kit.html`));
    vi.stubGlobal('fetch', fetch);
    render(<DesignSystemSurface preview={preview} inView />);
    const frame = await screen.findByTitle('Bento showcase preview');
    expect(frame.getAttribute('src')).toBe(`od://app${files}/system/kit.html`);
    expect(new URL('../tokens.css', frame.getAttribute('src')!).href).toBe(`od://app${files}/tokens.css`);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(fetch).toHaveBeenCalledWith(entry, expect.objectContaining({
      method: 'HEAD',
      headers: expect.objectContaining({ 'x-od-workspace-id': 'team-a', 'x-od-design-system-preview': '1' }),
    }));
  });

  it('ignores late metadata after a workspace switch and keeps synthetic showcases accessible', async () => {
    vi.stubGlobal('location', new URL('od://app/'));
    let finish!: (response: Response) => void;
    const first = new Promise<Response>((resolve) => { finish = resolve; });
    const secondEntry = '/api/design-systems/user%3Abento/showcase';
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(packagedResponse(secondEntry)));
    const { rerender } = render(<DesignSystemSurface preview={preview} inView />);
    expect(screen.queryByTitle('Bento showcase preview')).toBeNull();
    rerender(<DesignSystemSurface preview={{ ...preview, workspaceContext: null }} inView />);
    const frame = await screen.findByTitle('Bento showcase preview');
    expect(frame.getAttribute('src')).toBe(`od://app${secondEntry}`);
    await act(async () => finish(packagedResponse(entry, `${files}/system/kit.html`)));
    expect(frame.getAttribute('src')).toBe(`od://app${secondEntry}`);
  });
});
