import { ApiError } from '../../api/job-poll.ts';

export function portraitError(error: unknown): string {
  if (error instanceof TypeError || (error instanceof ApiError && error.status === 0)) {
    return '网络中断，结果暂时未知。请先查看角色库，避免重复生成。';
  }
  if (error instanceof ApiError) {
    const code = (error.body as { code?: string } | null)?.code ?? '';
    const message = error.message.trim();
    // Only display the portrait route's localized errors. Older servers and
    // gateways can return English diagnostics, upstream bodies or credentials.
    if (/^PORTRAIT_[A-Z_]+$/.test(code) && message.length <= 240 && /\p{Script=Han}/u.test(message) &&
        !/[\r\n{}<>]|https?:|Bearer\s|sk-|api[_ -]?key|HTTP\b|provider_error|request_id/i.test(message)) {
      return message;
    }
    if (code === 'INVALID_MEDIA') return '返回的图片无法读取，请换个模型或上传参考图。';
    if (error.status === 429) return '生图请求过于频繁，请稍后重试。';
    if (error.status === 401) return '登录已失效，请重新登录后重试。';
  }
  return '未收到可用的定妆照，请检查生图模型或上传参考图。';
}

// The same synchronous lock covers single clicks and batches. Leaving a draft
// stops subsequent requests and prevents a late result being applied to a new run.
export async function runPortraitQueue<T, R>(
  lock: { current: AbortController | null }, items: T[],
  generate: (item: T, index: number) => Promise<R>,
  accept: (item: T, result: R) => void,
) {
  if (lock.current || !items.length) return;
  const controller = new AbortController();
  lock.current = controller;
  try {
    for (const [index, item] of items.entries()) {
      if (controller.signal.aborted) break;
      try {
        const result = await generate(item, index);
        if (!controller.signal.aborted) accept(item, result);
      } catch (error) {
        if (!controller.signal.aborted) return { item, error, remaining: items.length - index - 1 };
        break;
      }
    }
    return null;
  } finally {
    lock.current = null;
  }
}
