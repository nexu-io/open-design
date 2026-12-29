import type { AgentToolEvent } from './agent-types.ts';
import { normalizeOpenTvToolName } from './agent-utils.ts';

// Persist the reason separately so the timeline can render historical turns in either locale.
const reasons = {
  denied: ['You declined this action. It did not run.', '你已拒绝此操作，未执行。'],
  chargeDenied: ['You declined the potential charges. The action did not run.', '你已拒绝本次可能产生的扣费，操作未执行。'],
  expired: ['Confirmation timed out after 2 minutes. The action did not run. Send the request again to retry.',
    '等待确认已超过 2 分钟，操作未执行。请重新发送请求后及时确认。'],
  unverified: ['Could not verify approval. The action did not run.', '无法验证确认结果，操作未执行。'],
  scope: ['Workflow not run. Choose “Selected nodes only” or “Allow all this turn” in the execution scope menu, then send again.',
    '工作流未运行。请在本轮运行范围中选择“仅限选中节点”或“本轮允许整图”，再重新发送。'],
  selection: ['Workflow not run. Select the intended nodes and choose “Selected nodes only”, then send again.',
    '工作流未运行。请先选中要运行的节点，选择“仅限选中节点”，再重新发送。'],
};
export type ActionBlockReason = keyof typeof reasons;

export function actionBlockMessage(reason: ActionBlockReason, zh = false) {
  return reasons[reason][zh ? 1 : 0];
}

export function mayUseCredits(tool?: string) {
  return tool === 'opentv_run_workflow' || tool === 'opentv_run_node' || tool === 'opentv_extract_entities';
}

// Older sessions also persisted the success label on failed and pending calls.
export function generationLabel(event: Pick<AgentToolEvent, 'tool' | 'status' | 'summary'>, reason?: ActionBlockReason, zh = false) {
  const tool = normalizeOpenTvToolName(event.tool);
  const workflow = tool === 'opentv_run_workflow' || tool === 'run_workflow';
  if (!workflow && tool !== 'opentv_run_node' && tool !== 'run_node') return undefined;
  if (event.status === 'completed') {
    return workflow ? zh ? '已执行画布工作流' : 'Executed canvas workflow'
      : zh ? '已生成节点输出' : 'Generated node output';
  }
  if (event.status === 'running') {
    return workflow ? zh ? '运行画布工作流' : 'Run canvas workflow'
      : zh ? '生成节点输出' : 'Generate node output';
  }
  const blocked = reason || /outside the authorized scope|only the explicitly authorized nodes|whole-canvas permission|no fallback is authorized|required provider .* has no credentials|not approved|denied|declined|blocked/i.test(event.summary ?? '');
  if (workflow) return blocked ? zh ? '工作流已阻止' : 'Workflow blocked' : zh ? '工作流运行失败' : 'Workflow failed';
  return blocked ? zh ? '节点生成已阻止' : 'Node generation blocked' : zh ? '节点生成失败' : 'Node generation failed';
}
