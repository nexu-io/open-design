import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  WORKFLOW_APPS_BRIDGE_NAMESPACE,
  buildWorkflowAppsEmbedUrl,
  isWorkflowAppsChildMessage,
  isWorkflowAppsHostSyncMessage,
} from '@open-design/workflow-apps-contracts';

const pkgRoot = fileURLToPath(new URL('../', import.meta.url));

describe('workflow-apps-web standalone bundle & host bridge contract', () => {
  it('produces a self-hosted /workflow-apps-ui/ dist bundle cleanly', async () => {
    const indexPath = path.join(pkgRoot, 'dist/index.html');
    assert.equal(existsSync(indexPath), true, 'Run npm run build before test');
    const html = await readFile(indexPath, 'utf8');
    assert.match(html, /\/workflow-apps-ui\/assets\//);
  });

  it('validates host<->iframe bridge messages and embed URLs', () => {
    const url = buildWorkflowAppsEmbedUrl({
      slug: 'drama-ad',
      theme: 'dark',
      locale: 'zh-CN',
      workspaceId: 'ws_123',
      stageInsetPx: 48,
    });
    assert.match(url, /^\/workflow-apps-ui\/drama-ad\?/);
    assert.match(url, /embed=studio/);
    assert.match(url, /theme=dark/);
    assert.match(url, /workspaceId=ws_123/);
    assert.match(url, /inset=48/);

    assert.equal(
      isWorkflowAppsHostSyncMessage({
        namespace: WORKFLOW_APPS_BRIDGE_NAMESPACE,
        type: 'host_sync',
        theme: 'light',
        locale: 'en',
      }),
      true,
    );
    assert.equal(
      isWorkflowAppsChildMessage({
        namespace: WORKFLOW_APPS_BRIDGE_NAMESPACE,
        type: 'request_login',
        hookId: 'header_signin',
      }),
      true,
    );
    assert.equal(isWorkflowAppsChildMessage({ namespace: 'wrong', type: 'app_ready', slug: 'x' }), false);
  });

  it('keeps multi-script title switching decoupled from ODUI Checkbox full-bleed input overlay (OPEND-10346)', async () => {
    const appSource = await readFile(path.join(pkgRoot, 'src/App.tsx'), 'utf8');
    // open-design-ui Checkbox renders a full-size absolute <input> over its label;
    // interactive children inside <Checkbox>...</Checkbox> would have clicks swallowed.
    const checkboxBlocks = appSource.match(/<Checkbox\b[\s\S]*?(?:\/>|<\/Checkbox>)/g) ?? [];
    assert.ok(checkboxBlocks.length > 0, 'Expected at least one ODUI Checkbox in App.tsx');
    for (const block of checkboxBlocks) {
      assert.doesNotMatch(
        block,
        /<\/Checkbox>/,
        'Do not wrap interactive children inside <Checkbox>; keep title buttons as siblings',
      );
    }
    assert.match(appSource, /className="wf-script-title"[\s\S]*?onClick=\{\(\) => setActiveDraftId\(d\.id\)\}/);
  });
});
