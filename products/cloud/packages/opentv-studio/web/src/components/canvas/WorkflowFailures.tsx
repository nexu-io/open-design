import { LazyStyle } from '../common/LazyStyle';
import failureCss from './workflow-failures.css?inline';
import React, { useRef, useState } from 'react';
import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { videoOrderOwner } from '@shared/video-order-inputs';
import type { NodeFailure } from '@shared/workflow-scope';
import { failureGuide, warningCount } from '@/i18n/workflow-failure';
import { videoOrders } from '@/i18n/video-orders';
import { useAppStore } from '@/store/useAppStore';
import { isContentSafetyError } from '@/utils/errorDisplay';
import { displayNodeLabel } from '@/utils/nodeVisuals';

export function WorkflowFailures({ noticeRef }: { noticeRef: React.Ref<HTMLDivElement> }) {
  const canvas = useAppStore(s => s.getActiveCanvas());
  const project = useAppStore(s => s.getActiveProject());
  const jobs = useAppStore(s => s.jobs);
  const locale = useAppStore(s => s.locale);
  const copy = failureGuide[locale];
  const [dismissed, dismiss] = useState<string>();
  const [checking, setChecking] = useState(false);
  const cursor = useRef(new Map<string, number>());
  if (!canvas || !project) return null;
  const job = jobs.filter(j => j.kind === 'workflow' && j.projectId === project.id && j.canvasId === canvas.id)
    .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))[0];
  if (!job?.finishedAt || !job.nodeFailures?.length || job.id === dismissed ||
      job.status === 'cancelled') return null;
  const groups = new Map<NodeFailure['reason'], string[]>();
  const queries = new Map<string, string>();
  const warnings = new Map<number, string[]>();
  const nodes = new Map(canvas.nodes.map(n => [n.id, n]));
  for (const { nodeId, jobId, reason: original, taskId, batchWarning } of job.nodeFailures) {
    let reason = original;
    let warning = batchWarning;
    const node = nodes.get(nodeId);
    if (!node) continue;
    const label = displayNodeLabel(node.data) || nodeId;
    if (reason === 'order' && taskId) {
      const order = project.videoOrders?.findLast(o => o.canvasId === canvas.id && o.nodeId === nodeId && o.taskId === taskId);
      if (order?.status === 'failed' && !order.supersededBy && jobId && node.data.lastJobId === jobId &&
          videoOrderOwner(order, node.data) === jobId && node.data.status === 'error') {
        warning = node.data.batchWarning;
        reason = isContentSafetyError(node.data.errorMessage ?? '') ? 'policy'
          : node.data.errorCode === 'insufficient_balance' ? 'balance' : 'other';
      }
      if (order?.status === 'saved' && node.data.status === 'completed') continue;
      if (order?.status === 'pending' || order?.status === 'succeeded') queries.set(order.id, label);
    }
    if (warning && node.data.lastJobId === jobId &&
        (node.data.status === 'waiting' || (node.data.status === 'error' && node.data.batchWarning))) {
      const count = warningCount(node.data.batchCount);
      const labels = warnings.get(count) ?? [];
      labels.push(label);
      warnings.set(count, labels);
    }
    const ids = groups.get(reason) ?? [];
    ids.push(nodeId);
    groups.set(reason, ids);
  }
  if (!groups.size) return null;
  return (
    <div ref={noticeRef} className="otv-toast-stack otv-workflow-errors" onDoubleClick={event => event.stopPropagation()}>
      <LazyStyle id="workflow-failures" css={failureCss} />
      <Alert className="otv-toast otv-failure-notice" variant="error" compact closable closeLabel={copy.close} onClose={() => dismiss(job.id)}
        description={
          <span className="otv-failure-list">
            {[...groups].map(([reason, ids]) => (
              <Button key={reason} type="button" size="xs" variant="ghost" title={copy.locate} onClick={() => {
                const index = cursor.current.get(reason) ?? 0;
                useAppStore.getState().requestFocusNode(ids[index % ids.length]);
                cursor.current.set(reason, index + 1);
              }}>{copy[reason]} ({ids.length})</Button>
            ))}
            {[...warnings].map(([count, labels]) => (
              <span key={count} className="otv-batch-warning">{labels.join(', ')} · {copy.batch(count)}</span>
            ))}
            {[...queries].map(([id, label]) => (
              <Button key={id} type="button" size="xs" variant="secondary" disabled={checking} onClick={async () => {
                setChecking(true);
                try { await useAppStore.getState().recoverVideoOrder(id); }
                finally { setChecking(false); }
              }}>{videoOrders[locale].checkOriginal} · {label}</Button>
            ))}
          </span>
        }
      />
    </div>
  );
}
