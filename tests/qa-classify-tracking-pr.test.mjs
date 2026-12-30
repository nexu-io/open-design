import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyTrackingPr,
  buildCommentBody,
  COMMENT_MARKER,
  LABEL_PURE,
  LABEL_MIXED,
} from '../scripts/qa/classify-tracking-pr.mjs';

test('open-design pure web analytics PR routes to Jarvis', () => {
  const res = classifyTrackingPr({
    title: 'fix(analytics): add event prop',
    labels: [],
    files: [
      { filename: 'apps/web/src/analytics/events.ts' },
      { filename: 'apps/daemon/tests/analytics-env.test.ts' },
    ],
  });
  assert.equal(res.classification, 'pure_tracking');
  assert.equal(res.needsCaliberReview, false);
  const body = buildCommentBody(res, 10500);
  assert.ok(body.includes(COMMENT_MARKER));
  assert.ok(body.includes(LABEL_PURE));
});

test('open-design attribution/auth analytics triggers caliber review', () => {
  const res = classifyTrackingPr({
    title: 'feat(analytics): update amr attribution',
    labels: [],
    files: [
      { filename: 'apps/web/src/analytics/amr-attribution.ts' },
      { filename: 'apps/web/src/analytics/amr-auth.ts' },
    ],
  });
  assert.equal(res.classification, 'pure_tracking');
  assert.equal(res.needsCaliberReview, true);
  assert.equal(res.highRiskFiles.length, 0);
  assert.ok(buildCommentBody(res, 10501).includes('口径例外提醒'));
});

test('open-design mixed PR keeps normal QA coverage', () => {
  const res = classifyTrackingPr({
    title: 'feat(tracking): add button event',
    labels: [],
    files: [
      { filename: 'apps/web/src/analytics/client.ts' },
      { filename: 'apps/web/src/components/Toolbar.tsx' },
    ],
  });
  assert.equal(res.classification, 'mixed_tracking');
  assert.ok(buildCommentBody(res, 10502).includes(LABEL_MIXED));
});

test('rename from non-tracking dir into analytics is mixed_tracking', () => {
  const res = classifyTrackingPr({
    title: 'refactor(analytics): move file',
    labels: [],
    files: [{
      status: 'renamed',
      previous_filename: 'apps/web/src/utils/foo.ts',
      filename: 'apps/web/src/analytics/foo.ts',
    }],
  });
  assert.equal(res.classification, 'mixed_tracking');
});

test('output labels do not self-trigger', () => {
  const res = classifyTrackingPr({
    title: 'fix(ui): spacing',
    labels: [{ name: LABEL_PURE }],
    files: [{ filename: 'apps/web/src/App.tsx' }],
  });
  assert.equal(res.classification, 'non_tracking');
});

test('incomplete file list fails closed', () => {
  const res = classifyTrackingPr({
    title: 'feat(tracking): update',
    labels: [],
    files: [{ filename: 'apps/web/src/analytics/events.ts' }],
    filesComplete: false,
  });
  assert.equal(res.classification, 'mixed_tracking');
});
