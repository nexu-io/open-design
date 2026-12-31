import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  getBundledDesignSystem,
  listBundledDesignSystems,
  listBundledTemplateSummaries,
  readBundledDesignSystemPreviewHtml,
  readBundledTemplatePreviewHtml,
  resolveBundledTemplate,
} from '../src/collab/catalog.js';
import { createCollabHandlers } from '../src/collab/http.js';
import { normalizeHttpRoute } from '../src/observability/lens.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

describe('Bundled design templates & 152 read-only design systems (PRD 3.4)', () => {
  it('loads starter templates plus bundled official HTML templates', () => {
    const summaries = listBundledTemplateSummaries();
    assert.ok(summaries.length >= 100, `expected >= 100 bundled templates, got ${summaries.length}`);
    assert.equal(summaries[0]?.templateId, 'blank');
    assert.equal(summaries[1]?.templateId, 'portfolio');
    const dashboard = summaries.find(item => item.templateId === 'dashboard');
    assert.ok(dashboard, 'expected dashboard template in bundled catalog');
    assert.equal(dashboard.mode, 'prototype');
    assert.equal(dashboard.entryPath, 'index.html');
    assert.ok(dashboard.description && dashboard.description.length > 10);
    assert.match(dashboard.previewPosterUrl ?? '', /^https:\/\/repo-assets\.open-design\.ai\/plugin-previews\/example-dashboard\/[0-9a-f]{16}\/poster\.jpg$/);
    assert.match(dashboard.previewVideoUrl ?? '', /^https:\/\/repo-assets\.open-design\.ai\/plugin-previews\/example-dashboard\/[0-9a-f]{16}\/preview\.mp4$/);
    assert.ok((dashboard.previewHoldMs ?? 0) > 0);
    assert.ok((dashboard.previewDurationMs ?? 0) > 0);
    assert.equal(summaries[0]?.previewVideoUrl, undefined, 'starter blank template has no baked clip');

    const soft = 'web-prototype-taste-soft';
    assert.match(readBundledTemplatePreviewHtml(soft), /<noscript><style>.reveal/);
    assert.doesNotMatch(resolveBundledTemplate(soft)!.files[0]!.content, /<noscript><style>.reveal/);

    const resolved = resolveBundledTemplate('dashboard');
    assert.ok(resolved);
    assert.equal(resolved.files.length, 1);
    assert.equal(resolved.files[0]?.path, 'index.html');
    assert.match(resolved.files[0]!.content, /<!doctype html|<html/i);

    const html = readBundledTemplatePreviewHtml('dashboard');
    assert.match(html, /<!doctype html|<html/i);
  });

  for (const [id, content] of [
    ['flowai-live-dashboard-template', 'Team Members'],
    ['trading-analysis-dashboard-template', 'Cumulative PnL'],
  ] as const) {
    it(`serves ${id} directly without a nested authenticated request`, () => {
      const html = readBundledTemplatePreviewHtml(id);
      assert.doesNotMatch(html, /<iframe\b/i);
      assert.ok(html.includes(content));
    });
  }

  it('loads all 152 read-only official design systems with swatches and safe previews', () => {
    const systems = listBundledDesignSystems();
    assert.equal(systems.length, 152);
    const airbnb = systems.find(item => item.id === 'airbnb');
    assert.ok(airbnb);
    assert.equal(airbnb.readOnly, true);
    assert.ok(airbnb.swatches.length >= 3);
    assert.equal(airbnb.previewPages[0]?.path, 'components.html');
    assert.ok(airbnb.previewPages.some(page => page.path === 'colors.html'));

    const detail = getBundledDesignSystem('airbnb');
    assert.ok(detail.designMd.length > 50);
    assert.ok(detail.tokensCss && detail.tokensCss.includes(':root'));

    const preview = readBundledDesignSystemPreviewHtml('airbnb', 'colors.html');
    assert.match(preview, /<html|<!doctype html/i);
    assert.match(preview, /data-od-inlined="tokens\.css"/);
    assert.doesNotMatch(preview, /href=["']\.\.\/tokens\.css["']/i);

    assert.throws(() => readBundledDesignSystemPreviewHtml('airbnb', '../manifest.json'), /not found/i);
    assert.throws(() => getBundledDesignSystem('../etc/passwd'), /not found/i);

    // Case-insensitive slug, prefixed ID, and exact display name resolution (OPEND-8324)
    assert.equal(getBundledDesignSystem('Airbnb').id, 'airbnb');
    assert.equal(getBundledDesignSystem('design-system:Airbnb').id, 'airbnb');
    assert.equal(getBundledDesignSystem('Clean').id, 'clean');
  });

  it('normalizes catalog routes for observability', () => {
    assert.equal(normalizeHttpRoute('/api/design/templates/dashboard/preview'), '/api/design/templates/:templateId/preview');
    assert.equal(normalizeHttpRoute('/api/design/design-systems'), '/api/design/design-systems');
    assert.equal(normalizeHttpRoute('/api/design/design-systems/airbnb'), '/api/design/design-systems/:designSystemId');
    assert.equal(
      normalizeHttpRoute('/api/design/design-systems/airbnb/preview/colors.html'),
      '/api/design/design-systems/:designSystemId/preview/:page',
    );
  });

  it('creates workspace-scoped projects from both official templates and read-only design systems', async (t) => {
    const db = createSqlitePgDb(t);
    const shelf = createMemoryShelf();
    const handlers = createCollabHandlers({
      db,
      shelf,
      authorizeDesign: createMockAuthorizeDesign({
        appUserId: 'u-catalog',
        workspaceId: 'ws-team-cat',
        workspaceMemberId: 'm-catalog',
        workspaceType: 'team',
        role: 'owner',
        effectiveWriteAccess: 'writable',
        membershipVersion: null,
      }),
    });

    const listRes = await handlers.listTemplates();
    assert.equal(listRes.status, 200);
    const templates = await listRes.json() as Array<{ templateId: string; files?: unknown }>;
    assert.ok(templates.length >= 100);
    assert.equal(templates[0]?.files, undefined, 'catalog list should stay lightweight without raw files');

    const dsListRes = await handlers.listDesignSystems();
    assert.equal(dsListRes.status, 200);
    const systems = await dsListRes.json() as Array<{ id: string }>;
    assert.equal(systems.length, 152);

    const dsDetailRes = await handlers.getDesignSystem('airbnb');
    assert.equal(dsDetailRes.status, 200);
    const dsDetail = await dsDetailRes.json() as { id: string; designMd: string; tokensCss: string };
    assert.equal(dsDetail.id, 'airbnb');
    assert.ok(dsDetail.designMd.length > 0);

    const dsPreviewRes = await handlers.getDesignSystemPreview('airbnb', 'colors.html');
    assert.equal(dsPreviewRes.status, 200);
    assert.match(dsPreviewRes.headers.get('content-type') ?? '', /text\/html/);

    // Create project from an official template in team workspace
    const tplCreateRes = await handlers.createProjectFromTemplate('ws-team-cat', {
      templateId: 'dashboard',
      requestId: randomUUID(),
    });
    assert.equal(tplCreateRes.status, 201);
    const tplProject = await tplCreateRes.json() as { workspaceId: string; templateId: string; filesManifest: Array<{ path: string }> };
    assert.equal(tplProject.workspaceId, 'ws-team-cat');
    assert.equal(tplProject.templateId, 'dashboard');
    assert.ok(tplProject.filesManifest.some(f => f.path === 'index.html'));

    // Create project seeded with a read-only design system in team workspace
    const dsCreateRes = await handlers.createProjectFromTemplate('ws-team-cat', {
      templateId: 'blank',
      designSystemId: 'airbnb',
      requestId: randomUUID(),
    });
    assert.equal(dsCreateRes.status, 201);
    const dsProject = await dsCreateRes.json() as {
      projectId: string;
      workspaceId: string;
      title: string;
      filesManifest: Array<{ path: string; sizeBytes: number }>;
    };
    assert.equal(dsProject.workspaceId, 'ws-team-cat');
    assert.equal(dsProject.title, 'Airbnb');
    const paths = dsProject.filesManifest.map(f => f.path).sort();
    assert.deepEqual(paths, ['DESIGN.md', 'index.html', 'tokens.css']);
    const indexEntry = dsProject.filesManifest.find(f => f.path === 'index.html');
    assert.ok(indexEntry && indexEntry.sizeBytes > 10_000, 'should seed rich official components.html');
  });
});
