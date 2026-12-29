import { RemakeError } from './url-ingest.ts';

// Provider errors may contain prompts, signed URLs and credentials. Return only
// fixed messages and log a task reference for support, never the upstream body.
export function portraitError(error: unknown): RemakeError {
  const e = error instanceof Error ? error as Error & { status?: number } : undefined;
  const msg = e?.message ?? '';
  const status = e?.status ?? Number(msg.match(/\bHTTP (\d{3})\b/)?.[1]);
  const fail = (kind: string, message: string, http: RemakeError['status'] = 502) =>
    new RemakeError(http, 'PORTRAIT_' + kind, message);
  if (/failed to download|download failed|without assets/i.test(msg)) {
    return fail('DOWNLOAD', '生图任务已完成，但没能取回图片。请先检查生成记录，避免重复生成。');
  }
  if (status === 401 || /not signed in|invalid_token|auth_expired/i.test(msg)) {
    return fail('AUTH', '生图服务登录已失效，请在设置里重新登录或检查授权。');
  }
  if (status === 402 || /insufficient[_ ](balance|credits|funds)/i.test(msg)) {
    return fail('BALANCE', '当前账户余额不足，请检查生图账户的可用额度。');
  }
  if (/content[_ -]?(policy|filter|moderation)|safety[_ -]?(check|filter|violation)|moderation_blocked|未通过审核/i.test(msg)) {
    return fail('CONTENT', '这次定妆未通过内容审核，请检查角色描述和画面风格。', 422);
  }
  if (status === 429 || /concurrency_limit|rate_limit|too_many_requests/i.test(msg)) {
    return fail('BUSY', '生图请求过于频繁，等其他任务完成后再试。', 429);
  }
  if (status === 403 || /tier_(model_not_entitled|limit_exceeded)/i.test(msg)) {
    return fail('ACCESS', '当前账户无权使用此生图模型，请检查工作区或换一个可用模型。', 422);
  }
  if (e?.name === 'ModelUnavailableError' || e?.name === 'NoAccountModelError' ||
      /unknown or unavailable model|model_not_found|invalid model modality|no enabled provider/i.test(msg)) {
    return fail('MODEL', '所选模型当前无法生成定妆照，请换一个支持文生图的模型。', 422);
  }
  if (e?.name === 'MissingProviderCredentialsError' || /missing api key|no provider is enabled/i.test(msg)) {
    return fail('CONFIG', '生图服务未启用或缺少授权，请在设置里检查模型供应商。', 422);
  }
  if (/output profile|aspect_ratio|unsupported resolution/i.test(msg)) {
    return fail('PROFILE', '此模型不支持当前定妆画幅或分辨率，请换一个生图模型。', 422);
  }
  if (status === 400 || status === 422) {
    return fail('INPUT', '生图服务未接受这次请求，请检查角色描述或换一个生图模型。', 422);
  }
  if (status === 504 || status === 408 || e?.name === 'TimeoutError' || /timed? ?out|ETIMEDOUT/i.test(msg)) {
    return fail('TIMEOUT', '等待定妆照超时，任务可能还在运行。请先检查生成记录，避免重复生成。', 504);
  }
  if (/fetch failed|network|ECONN|ENOTFOUND/i.test(msg)) {
    return fail('NETWORK', '与生图服务的连接中断，结果暂时未知。请先检查生成记录，避免重复生成。');
  }
  if (/task (failed|expired|cancelled|canceled)|provider_error/i.test(msg)) {
    return fail('TASK', '生图服务已接单，但没能完成定妆。请单独重试这个角色或换一个模型。');
  }
  if (status >= 500) return fail('PROVIDER', '生图服务暂时不可用，请稍后重试或换一个模型。');
  return fail('FAILED', '没有拿到可用的定妆照，请换一个生图模型或上传参考图。');
}

export function reportPortraitFailure(error: unknown): never {
  const failure = portraitError(error);
  const task = error instanceof Error && error.message.match(/\(task_id=([\w-]{6,120})\)$/)?.[1];
  console.warn('[remake] cast', failure.code, task ? 'task_id=' + task : '');
  throw failure;
}
