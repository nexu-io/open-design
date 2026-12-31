import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { V2_STUDIOS } from '../../tracking/v2/enums.ts';
import { normalizeStudio } from '../../tracking/v2/contract.ts';
import { resolveMediaGenerateTrackingAttribution } from '../../src/services/media-tracking-attribution.ts';
import { parseWebMcpTrackingReport } from '../../src/routes/webmcp-tracking.ts';
import {
  emitWorkflowRunUsableReached,
  resolveWorkflowAppV2Studio,
} from '../../src/services/workflow-app-runner.ts';
import type { CloudTrackingHandle } from '../../src/cloud-tracking.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { WorkflowAppRunRecord } from '../../shared/workflow-apps.ts';

describe('Tracking v2 TV & Marketing studio attribution', () => {
  it('includes tv and marketing in V2_STUDIOS and splits normalizeStudio cleanly', () => {
    assert.ok(V2_STUDIOS.includes('tv'));
    assert.ok(V2_STUDIOS.includes('marketing'));

    for (const slug of ['tv', 'opentv', 'short-drama', 'shortdrama', 'short_drama', 'drama', 'drama-ad', 'drama_ad']) {
      assert.equal(normalizeStudio(slug), 'tv', `expected ${slug} -> tv`);
    }
    for (const slug of ['ads', 'openads', 'open_ads', 'marketing', 'ad_studio']) {
      assert.equal(normalizeStudio(slug), 'marketing', `expected ${slug} -> marketing`);
    }
    for (const slug of ['openmotion', 'video', 'cinema', 'sound', 'audio']) {
      assert.equal(normalizeStudio(slug), 'motion', `expected ${slug} -> motion`);
    }
  });

  it('preserves tv and marketing in media attribution and WebMCP report parser', () => {
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: 'run_drama_1',
        explicitStudio: 'tv',
      }),
      { studio: 'tv', workType: 'motion' },
    );
    assert.deepEqual(
      resolveMediaGenerateTrackingAttribution({
        caller: 'user',
        isPilotTurn: false,
        projectId: 'run_ads_1',
        explicitStudio: 'marketing',
        explicitWorkType: 'design',
      }),
      { studio: 'marketing', workType: 'design' },
    );

    const tvParsed = parseWebMcpTrackingReport({
      call_id: '11111111-1111-4111-8111-111111111111',
      tool_name: 'openmotion_studio_inspect',
      outcome: 'success',
      duration_ms: 42,
      studio: 'tv',
    });
    assert.equal(tvParsed?.studio, 'tv');

    const mktParsed = parseWebMcpTrackingReport({
      call_id: '22222222-2222-4222-8222-222222222222',
      tool_name: 'openmotion_studio_inspect',
      outcome: 'success',
      duration_ms: 19,
      studio: 'marketing',
    });
    assert.equal(mktParsed?.studio, 'marketing');
  });

  it('emits work_usable_reached with studio=tv for drama-ad and deduplicates repeat transitions', async () => {
    assert.equal(resolveWorkflowAppV2Studio('drama-ad'), 'tv');
    assert.equal(resolveWorkflowAppV2Studio('campaign-batch'), 'marketing');

    const emitted: Array<{ actor: unknown; props: unknown }> = [];
    const cloudTracking = {
      trackWorkUsableReached(actor: unknown, props: unknown) {
        emitted.push({ actor, props });
        return true;
      },
    } as unknown as CloudTrackingHandle;

    let inserted = true;
    const workUsableMilestones = {
      async recordUsableReached() {
        const current = inserted;
        inserted = false;
        return { inserted: current, usableSeq: 1, sinceCreatedMs: 1200 };
      },
    };

    const run = {
      appSlug: 'drama-ad',
      runId: 'run_tv_001',
      createdAt: new Date(Date.now() - 1200).toISOString(),
    } as WorkflowAppRunRecord;
    const actor = {
      userId: 'u_1',
      appUserId: 'app_u_1',
      externalWorkspaceId: 'ws_ext_1',
      workspaceType: 'personal',
      email: null,
    } as AuthContext;

    await emitWorkflowRunUsableReached({ cloudTracking, workUsableMilestones: workUsableMilestones as never }, run, actor);
    await emitWorkflowRunUsableReached({ cloudTracking, workUsableMilestones: workUsableMilestones as never }, run, actor);

    assert.equal(emitted.length, 1);
    assert.deepEqual(
      {
        studio: (emitted[0].actor as { studio: string }).studio,
        workType: (emitted[0].actor as { workType: string }).workType,
        props: emitted[0].props,
      },
      {
        studio: 'tv',
        workType: 'motion',
        props: {
          work_id: 'run_tv_001',
          usable_seq: 1,
          verification: 'preview_verified',
          has_manual_edit: false,
          since_created_ms: 1200,
        },
      },
    );
  });
});
