import { quoteSpecCode, quoteSpecMessage, readQuoteSpec } from '../../../../../packages/opentv-shared/quote-spec.ts';

// Production and chat can report a failed setting without exposing arbitrary provider text.
export function jobNotice(job?: { status: string; error_code: string | null; error_message: string | null }) {
  if (job?.status !== 'failed' || job.error_code !== quoteSpecCode) return {};
  const { field, options } = readQuoteSpec(job.error_message ?? '');
  return { errorCode: quoteSpecCode, errorMessage: quoteSpecMessage(field, options) };
}
