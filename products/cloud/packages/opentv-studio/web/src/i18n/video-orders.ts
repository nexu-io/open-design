import type { WorkflowJob } from '@shared/types';
import type { Locale } from './index';
import { withLocaleFallback } from './locale.ts';

export function formatQueuedReason(
  job: Pick<WorkflowJob, 'queueReason' | 'queueAhead'> | undefined,
  isZh: boolean,
): string {
  if (job?.queueReason === 'video_slot') {
    if (typeof job.queueAhead === 'number' && job.queueAhead > 0) {
      return isZh
        ? `等待视频并发位（前方 ${job.queueAhead} 个）`
        : `Waiting for video slot (${job.queueAhead} ahead)`;
    }
    return isZh ? '等待视频并发位…' : 'Waiting for video slot…';
  }
  return isZh ? '排队等待中…' : 'Waiting in queue…';
}

const queueTranslations = {
  'zh-CN': {
    queued: '排队中',
    queuedEllipsis: '排队中…',
    queuedWaiting: '排队等待中',
    running: '生成中',
    generating: '正在生成…',
    generatingShort: '生成中…',
    done: '已完成',
    cancelled: '已取消',
    failed: '失败',
    cancelQueue: '取消排队',
    cancelQueueShort: '取消排队',
    cancelQueueNoCharge: '移出视频排队（未扣费）',
    cancelGeneration: '取消生成',
    cancelShort: '取消',
    stopAll: '停止全部',
    workflowRunning: '运行中',
    runningCount: (n: number) => `${n} 生成中`,
    queuedCount: (n: number) => `${n} 排队中`,
    videoQueued: '视频正在排队等待生成…',
    imageQueued: '图片正在排队等待生成…',
    audioQueued: '音频排队中…',
    jobKind: {
      workflow: '批量工作流',
      node: '节点生成',
      stitch: '视频合成',
      director: '3D 运镜录制',
      'extract-entities': '角色场景提取',
      export: '项目导出',
      import: '项目导入',
      'template-project': '模板创建',
      'template-canvas': '模板创建',
      'asset-copy': '素材复制',
      'asset-upload': '素材上传',
      'sculta-build': '3D 白模构建',
      'sculta-render': '3D 渲染',
      'agent-compact': '对话整理',
      'agent-message': 'Agent 回复',
    },
  },
  'en-US': {
    queued: 'Queued',
    queuedEllipsis: 'Queued…',
    queuedWaiting: 'Queued',
    running: 'Running',
    generating: 'Generating…',
    generatingShort: 'Generating…',
    done: 'Done',
    cancelled: 'Cancelled',
    failed: 'Failed',
    cancelQueue: 'Remove from queue',
    cancelQueueShort: 'Cancel Queue',
    cancelQueueNoCharge: 'Remove from queue (no charge)',
    cancelGeneration: 'Cancel generation',
    cancelShort: 'Cancel',
    stopAll: 'Stop all',
    workflowRunning: 'Running',
    runningCount: (n: number) => `${n} running`,
    queuedCount: (n: number) => `${n} queued`,
    videoQueued: 'Video clip queued…',
    imageQueued: 'Image queued…',
    audioQueued: 'Audio queued…',
    jobKind: {
      workflow: 'Workflow Run',
      node: 'Node Run',
      stitch: 'Video Stitch',
      director: '3D Recording',
      'extract-entities': 'Entity Extraction',
      export: 'Export',
      import: 'Import',
      'template-project': 'Template Setup',
      'template-canvas': 'Template Setup',
      'asset-copy': 'Asset Copy',
      'asset-upload': 'Asset Upload',
      'sculta-build': '3D Build',
      'sculta-render': '3D Render',
      'agent-compact': 'Context Compact',
      'agent-message': 'Agent Turn',
    },
  },
};

export const queueCopy: Record<Locale, typeof queueTranslations['zh-CN']> = withLocaleFallback({
  ...queueTranslations,
  'ja-JP': queueTranslations['en-US'],
  'ko-KR': queueTranslations['en-US'],
});

export function getQueueCopy(isZh: boolean) {
  return queueCopy[isZh ? 'zh-CN' : 'en-US'];
}

const translations = {
  'zh-CN': {
    original: '原工作区',
    timedOut: '等待超时，云端任务可能仍在处理中，仍可能扣费。',
    confirmNew: (id: string, saved: boolean) => `云端任务（${id}）${saved ? '的视频已取回' : '已确认未成功'}。重新下单可能重复扣费。确认提交新订单吗？`,
    pending: '平台已接单，仍可能扣费',
    ready: '生成成功，视频未保存',
    settledTransferBadge: '已生成待转存',
    settledTransferNotice: '视频已生成并结算，转存失败。请点击「取回原视频」按原单重试，不会重复扣费。',
    recoveringTransfer: '已触发原片重新转存（不重复扣费），请稍候…',
    query: '继续查询并取回',
    recover: '取回原视频',
    cancelRisk: '取消仅停止本地等待，仍可能扣费',
    stopped: '仅停止本地等待，仍可能扣费',
    stoppedDuringSubmit: (workspace: string) => `仅停止本地等待，未收到任务号，${workspace} 仍可能扣费。`,
    stoppedToast: (workspace: string) => `仅停止本地等待，${workspace} 仍可能扣费。可在任务队列查询。`,
    queuedCancelledToast: '已取消排队（未扣费）',
    workflowCancelledQueuedToast: '已取消排队任务（未扣费）',
    workflowCancelledNoChargeToast: '已取消任务（未扣费）',
    workflowCancelledMixedToast: (queued: number, dispatched: number) =>
      `已取消 ${queued} 个排队任务（未扣费）；${dispatched} 个已提交镜头仍可能扣费，可在任务队列查询。`,
    workflowCancelledDispatchedToast: (dispatched: number) =>
      `仅停止本地等待，${dispatched} 个已提交镜头仍可能扣费，可在任务队列查询。`,
    regenerate: '已有订单会先查询并取回原视频。另下新单可能重复扣费。继续吗？',
    processing: '平台仍在处理，请稍后再查',
    reconciling: '提交结果待确认，请勿重复下单。可稍后继续查询并取回。',
    failed: '平台任务未成功',
    recovered: '已取回原视频',
    recoveryError: '取回失败',
    switchedPending: (id: string) => `正在查询旧单（${id}），当前模型尚未提交。`,
    orderChanged: '视频订单已变化，未提交新订单。请核对后再操作。',
    checkOriginal: '查询旧单',
    confirmNewOnce: '确认新建一次',
    confirmNewOnceWarning: (id: string) => `旧单（${id}）仍待确认，之后仍可能成功并扣费。按当前设置新建一次可能重复扣费。旧单的结果之后仍可取回，会另存为一个版本，不覆盖新结果。确认新建吗？`,
    superseded: '已按新设置下单。旧单结果取回后另存为版本，不覆盖当前视频。',
  },
  'en-US': {
    original: 'Original workspace',
    timedOut: 'Local wait timed out. The cloud task may still be processing and charges may apply.',
    confirmNew: (id: string, saved: boolean) => `Cloud task ${id} ${saved ? 'was recovered' : 'did not succeed'}. A new order may incur another charge. Place a new order?`,
    pending: 'Accepted. Charges may still apply.',
    ready: 'Generated. Video not saved.',
    settledTransferBadge: 'Settled · Transfer pending',
    settledTransferNotice: 'Video generated and settled, but saving failed. Recover the original video without re-billing.',
    recoveringTransfer: 'Retrying original video transfer (no extra charge)…',
    query: 'Check and recover',
    recover: 'Recover original video',
    cancelRisk: 'Cancel stops local waiting only. Charges may still apply.',
    stopped: 'Stopped locally. Charges may still apply.',
    stoppedDuringSubmit: (workspace: string) => `Stopped locally. No task ID received. ${workspace} may still be charged.`,
    stoppedToast: (workspace: string) => `Stopped locally. ${workspace} may still be charged. Check Jobs for updates.`,
    queuedCancelledToast: 'Removed from queue (no charge)',
    workflowCancelledQueuedToast: 'Cancelled queued tasks (no charge)',
    workflowCancelledNoChargeToast: 'Cancelled workflow (no charge)',
    workflowCancelledMixedToast: (queued: number, dispatched: number) =>
      `Cancelled ${queued} queued task(s) (no charge); ${dispatched} submitted shot(s) may still incur charges. Check Jobs for updates.`,
    workflowCancelledDispatchedToast: (dispatched: number) =>
      `Stopped locally. ${dispatched} submitted shot(s) may still incur charges. Check Jobs for updates.`,
    regenerate: 'Existing orders will be checked for the original video. A new order may incur another charge. Continue?',
    processing: 'Still processing. Check again later.',
    reconciling: 'Submission result pending confirmation. Do not place another order. Check and recover later.',
    failed: 'The platform task did not succeed.',
    recovered: 'Original video recovered.',
    recoveryError: 'Recovery failed',
    switchedPending: (id: string) => `Checking original task ${id}. The current model has not been submitted.`,
    orderChanged: 'The video order changed. No new order was placed. Check it and try again.',
    checkOriginal: 'Check original order',
    confirmNewOnce: 'Confirm one new order',
    confirmNewOnceWarning: (id: string) => `Original task ${id} is still unconfirmed and may still succeed and be charged. One new order with the current settings may incur another charge. You can still recover the original result later. It is saved as another version and does not replace the new result. Place a new order?`,
    superseded: 'New order placed. A recovered original video is saved as another version and does not replace the current video.',
  },
};

// Only the model switch copy is translated. Other entries use English.
const switchCopy = {
  'ja-JP': {
    switchedPending: (id: string) => `元の注文（${id}）を確認しています。現在のモデルはまだ送信されていません。`,
    orderChanged: '動画の注文が変わりました。新規注文は送信していません。確認してからやり直してください。',
    checkOriginal: '元の注文を確認',
    confirmNewOnce: '新規注文を1回確定',
    confirmNewOnceWarning: (id: string) => `元の注文（${id}）はまだ未確定で、後で成功して課金される可能性があります。現在の設定で新規注文を1回行うと、重複して課金される場合があります。元の注文の結果は後で取得でき、別バージョンとして保存され、新しい結果を上書きしません。新規注文しますか？`,
    superseded: '新しい設定で注文しました。元の注文の動画を取得すると別バージョンとして保存され、現在の動画は上書きされません。',
  },
  'ko-KR': {
    switchedPending: (id: string) => `기존 주문(${id})을 확인하는 중입니다. 현재 모델은 아직 제출되지 않았습니다.`,
    orderChanged: '영상 주문이 변경되었습니다. 새 주문은 넣지 않았습니다. 확인한 뒤 다시 시도하세요.',
    checkOriginal: '기존 주문 확인',
    confirmNewOnce: '새 주문 1회 확인',
    confirmNewOnceWarning: (id: string) => `기존 주문(${id})은 아직 확인되지 않았으며 나중에 성공해 요금이 청구될 수 있습니다. 현재 설정으로 새 주문을 1회 넣으면 중복 청구될 수 있습니다. 기존 주문의 결과는 나중에도 가져올 수 있으며 별도 버전으로 저장되어 새 결과를 덮어쓰지 않습니다. 새 주문을 넣을까요?`,
    superseded: '새 설정으로 주문했습니다. 기존 주문의 영상을 가져오면 별도 버전으로 저장되며 현재 영상을 덮어쓰지 않습니다.',
  },
};

export const videoOrders = withLocaleFallback({
  ...translations,
  'ja-JP': { ...translations['en-US'], ...switchCopy['ja-JP'] },
  'ko-KR': { ...translations['en-US'], ...switchCopy['ko-KR'] },
});

// `needs_reconciliation`: the platform has not confirmed the submission result yet.
export function pendingOrderNotice(copy: typeof translations['en-US'], waitTimedOut?: boolean | 'needs_reconciliation') {
  return waitTimedOut === 'needs_reconciliation' ? copy.reconciling : waitTimedOut ? copy.timedOut : copy.pending;
}
