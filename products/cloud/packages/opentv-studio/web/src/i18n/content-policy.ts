import { withLocaleFallback, type Locale } from './locale.ts';

export const outputPolicyNotice: Record<Locale, string> = withLocaleFallback({
  'zh-CN': '生成结果未通过安全审核，请调整描述后重试',
  'en-US': 'The generated content did not pass safety checks. Adjust your prompt and try again.',
  'ja-JP': '生成されたコンテンツが安全性チェックに合格しませんでした。プロンプトを調整して、もう一度お試しください。',
  'ko-KR': '생성된 콘텐츠가 안전성 검사를 통과하지 못했습니다. 프롬프트를 수정한 후 다시 시도해 주세요.',
});
