import { z } from 'zod';

const optionalTrimmedString = z.preprocess((value) => {
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}, z.string().min(1).optional());

const optionalHttpsUrl = z.preprocess((value) => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
}, z.string().url().optional());

/** Optional Firecrawl Cloud web research config (opt-in when FIRECRAWL_API_KEY is set). */
export const firecrawlEnvSchema = {
  FIRECRAWL_API_KEY: optionalTrimmedString,
  FIRECRAWL_API_URL: optionalHttpsUrl.default('https://api.firecrawl.dev'),
  FIRECRAWL_MAX_CALLS_PER_5M: z.coerce.number().int().min(1).max(200).default(12),
  FIRECRAWL_MAX_CALLS_PER_HOUR: z.coerce.number().int().min(1).max(1000).default(60),
};
