import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPilotEventTranslator } from '../../gateway/cloud/pilot/events.ts';
import {
  classifySuperAgentTool,
  formatSuperAgentToolLabel,
  resolveProjectMutationIntentFromTool,
  resolveStructuredToolEventMeta,
  type SuperAgentFileOperation,
} from '../../shared/super-agent.ts';
import { normalizeToolName } from '../../tracking/v2/contract.ts';

type EmittedEvent = Parameters<Parameters<typeof createPilotEventTranslator>[0]>[0];

describe('OpenDesign Cloud Internet Image Search & Import Semantics, Events & Tracking (OPEND-7028)', () => {
  it('maps opendesign_image_search and opendesign_image_import across bare and MCP-prefixed tracking v2 forms', () => {
    assert.equal(normalizeToolName('opendesign_image_search'), 'opendesign_search');
    assert.equal(normalizeToolName('mcp__pilot__opendesign_image_search'), 'opendesign_search');
    assert.equal(normalizeToolName('opendesign_image_import'), 'asset_manage');
    assert.equal(normalizeToolName('mcp__pilot__opendesign_image_import'), 'asset_manage');
  });

  it('registers read-only search vs file-writing import semantics, labels, and project mutation intent', () => {
    const searchMeta = resolveStructuredToolEventMeta('opendesign_image_search', {
      slots: [{ id: 'bridge', query: '杭州 西湖断桥' }, { id: 'tea', query: '龙井茶园' }],
    });
    assert.equal(searchMeta.readOnly, true);
    assert.equal(searchMeta.domain, 'media');
    assert.equal(searchMeta.operation, 'image_search');

    const searchClassified = classifySuperAgentTool('opendesign_image_search', {
      slots: [{ id: 'bridge', query: '杭州 西湖断桥' }, { id: 'tea', query: '龙井茶园' }],
    });
    assert.equal(searchClassified.category, 'search');
    assert.equal(searchClassified.readOnly, true);
    assert.equal(searchClassified.label, 'Searched internet images');
    assert.equal(searchClassified.summary, '杭州 西湖断桥 (+1)');

    const importArgs = {
      items: [{ slot_id: 'bridge', candidate_token: 'pc1.tok', filename: 'west-lake-bridge' }],
    };
    const importMeta = resolveStructuredToolEventMeta('opendesign_image_import', importArgs);
    assert.equal(importMeta.readOnly, false);
    assert.equal(importMeta.domain, 'design');
    assert.equal(importMeta.operation, 'image_import');
    assert.equal(formatSuperAgentToolLabel('opendesign_image_import', importArgs), 'Imported asset into project');

    const importClassified = classifySuperAgentTool('opendesign_image_import', importArgs);
    assert.equal(importClassified.category, 'file_write');
    assert.equal(importClassified.readOnly, false);
    assert.equal(importClassified.summary, 'west-lake-bridge');

    assert.equal(
      resolveProjectMutationIntentFromTool(
        { tool: 'opendesign_image_import', status: 'completed', readOnly: false },
        importArgs,
      ),
      'website',
    );
    assert.equal(
      resolveProjectMutationIntentFromTool(
        { tool: 'opendesign_image_search', status: 'completed', readOnly: true },
        { slots: [{ id: 'a', query: 'b' }] },
      ),
      undefined,
    );
  });

  it('extracts imported assets/stock/* files and assets/stock/credits.json in Pilot event translator', async () => {
    const emitted: EmittedEvent[] = [];
    const translator = createPilotEventTranslator(
      async ev => {
        emitted.push(ev);
      },
      'turn-opend-7028',
      undefined,
      { gameId: 'proj_westlake_1' },
    );

    await translator.apply({
      kind: 'draft',
      text: '',
      reset: false,
      tools: [
        {
          callId: 'call_img_import_1',
          name: 'opendesign_image_import',
          args: {
            items: [
              { slot_id: 'bridge', candidate_token: 'pc1.1' },
              { slot_id: 'tea', candidate_token: 'pc1.2' },
            ],
          },
        } as never,
      ],
    });

    await translator.apply({
      kind: 'settled',
      event: {
        seq: 1,
        type: 'tool',
        callId: 'call_img_import_1',
        name: 'opendesign_image_import',
        outcome: 'ok',
        text: JSON.stringify({
          ok: true,
          attempted_count: 2,
          succeeded_count: 2,
          failed_count: 0,
          credits_file: 'assets/stock/credits.json',
          results: [
            {
              slot_id: 'bridge',
              status: 'ok',
              path: 'assets/stock/broken-bridge.jpg',
              project: 'proj_westlake_1',
              bytes: 184320,
            },
            {
              slot_id: 'tea',
              status: 'ok',
              path: 'assets/stock/tea-garden.webp',
              project: 'proj_westlake_1',
              bytes: 96120,
            },
          ],
        }),
      } as never,
    });

    const finished = emitted.find(e => e.type === 'tool.finished');
    assert.ok(finished && finished.type === 'tool.finished');
    assert.equal(finished.fileOp?.path, 'assets/stock/broken-bridge.jpg');
    assert.equal(finished.fileOp?.action, 'create');
    assert.match(finished.fileOp?.previewUrl ?? '', /\/games\/proj_westlake_1\/play\/assets\/stock\/broken-bridge\.jpg$/);
    assert.equal(finished.files?.length, 3);
    assert.deepEqual(
      finished.files?.map((f: SuperAgentFileOperation) => f.path),
      [
        'assets/stock/broken-bridge.jpg',
        'assets/stock/tea-garden.webp',
        'assets/stock/credits.json',
      ],
    );
  });

  it('omits game play previewUrl for Design project imports and _outputs imports without outputsFileUrl', async () => {
    const designEvents: EmittedEvent[] = [];
    const designTranslator = createPilotEventTranslator(
      async ev => {
        designEvents.push(ev);
      },
      'turn-design-7028',
      undefined,
      {
        outputsFileUrl: p => `/outputs-preview/${p}`,
      },
    );

    await designTranslator.apply({
      kind: 'settled',
      event: {
        seq: 1,
        type: 'tool',
        callId: 'call_design_import_1',
        name: 'opendesign_image_import',
        outcome: 'ok',
        text: JSON.stringify({
          ok: true,
          credits_file: 'assets/stock/credits.json',
          results: [
            {
              slot_id: 'bridge',
              status: 'ok',
              path: 'assets/stock/broken-bridge.jpg',
              project: '11111111-1111-4111-8111-111111111111',
              bytes: 184320,
            },
            {
              slot_id: 'loose',
              status: 'ok',
              path: 'assets/stock/loose-photo.png',
              project: '_outputs',
              bytes: 64000,
            },
          ],
        }),
      } as never,
    });

    const designFinished = designEvents.find(e => e.type === 'tool.finished');
    assert.ok(designFinished && designFinished.type === 'tool.finished');
    assert.equal(designFinished.files?.[0]?.path, 'assets/stock/broken-bridge.jpg');
    assert.equal(designFinished.files?.[0]?.previewUrl, undefined);
    assert.equal(designFinished.files?.[1]?.path, 'assets/stock/loose-photo.png');
    assert.equal(designFinished.files?.[1]?.previewUrl, '/outputs-preview/assets/stock/loose-photo.png');

    // When outputsFileUrl is unavailable, _outputs imports never fall back to a game play URL.
    const noOutputsUrlEvents: EmittedEvent[] = [];
    const gameWithOutputsTranslator = createPilotEventTranslator(
      async ev => {
        noOutputsUrlEvents.push(ev);
      },
      'turn-outputs-no-url-7028',
      undefined,
      { gameId: 'proj_game_only' },
    );

    await gameWithOutputsTranslator.apply({
      kind: 'settled',
      event: {
        seq: 1,
        type: 'tool',
        callId: 'call_outputs_import_1',
        name: 'opendesign_image_import',
        outcome: 'ok',
        text: JSON.stringify({
          ok: true,
          results: [
            {
              slot_id: 'loose',
              status: 'ok',
              path: 'assets/stock/loose-photo.png',
              project: '_outputs',
              bytes: 64000,
            },
          ],
        }),
      } as never,
    });

    const noOutputsFinished = noOutputsUrlEvents.find(e => e.type === 'tool.finished');
    assert.ok(noOutputsFinished && noOutputsFinished.type === 'tool.finished');
    assert.equal(noOutputsFinished.fileOp?.path, 'assets/stock/loose-photo.png');
    assert.equal(noOutputsFinished.fileOp?.previewUrl, undefined);
  });
});
