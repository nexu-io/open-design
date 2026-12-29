// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Button } from 'open-design-ui/button';
import { CloudVersionList } from '../../../packages/opendesign-studio/src/components/cloud/CloudVersionList';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';
import type { DesignVersionRecord } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { Menu } from '../components/ui/Menu';
import { OpenDesignToolbarProvider } from './openDesignToolbar';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function version(n: number, turn?: string, source: DesignVersionRecord['source'] = 'agent'): DesignVersionRecord {
  const id = 'version-' + n;
  return {
    version_id: id, project_id: 'project', shelf_revision: String(n), source, label: '', summary: '',
    restored_from_version_id: null, request_id: turn ? `pilot-turn:${turn}:${id}` : null,
    created_by_app_user_id: 'user', created_by_member_id: 'member', files_manifest: [],
    created_at: '2026-12-21T06:15:00Z',
  };
}

it('OPEND-9587 keeps the newest save per Pilot turn and the open snapshot selectable without changing history', async () => {
  const first = 'a'.repeat(64);
  const second = 'b'.repeat(64);
  const rows = [
    version(15, second), version(14, first), version(13, second), version(12, first),
    version(11, first, 'manual'), version(10, first, 'visual'), version(9, first, 'restore'),
    version(8, first, 'import'), version(7, first, 'fork'), version(6, first),
    version(5), version(4), version(3, 'invalid'),
    { ...version(2), request_id: version(14, first).request_id }, version(1, first, 'init'),
  ];
  const controller = { listVersions: vi.fn(async () => rows) };
  const onSelect = vi.fn();
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  async function show(id: string) {
    await act(async () => root.render(
      <OpenDesignLocaleProvider locale="en">
        <OpenDesignToolbarProvider>
          <Menu open trigger={<Button>History</Button>} aria-label="History" presentation="panel">
            <CloudVersionList controller={controller} headRevision="15" versionId={id} disabled={false} onSelect={onSelect} />
          </Menu>
        </OpenDesignToolbarProvider>
      </OpenDesignLocaleProvider>,
    ));
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  }
  try {
    const items = await show('version-6');
    expect(items.map(item => item.querySelector('strong')?.textContent)).toEqual(
      [15, 14, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(n => 'Version ' + n),
    );
    expect(items[7]?.getAttribute('aria-current')).toBe('true');
    await act(async () => items[7]!.click());
    expect(onSelect.mock.calls[0]?.[0]).toBe(rows[9]);
    const latest = await show('version-15');
    expect(latest).toHaveLength(12);
    expect(latest[0]?.getAttribute('aria-current')).toBe('true');
    expect(controller.listVersions).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(15);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
