import reviewCopy from '../../services/html-community/review-card.zh-CN.json' with { type: 'json' };
import { createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { createLogger, type Logger } from '../../infra/logger.ts';
import { reviewSettings, type ReviewConfig, type ReviewAction } from '../../services/html-community/review-card.ts';
import { HtmlCommunityError } from '../../services/html-community/policy.ts';
import type { applyReviewAction } from '../../services/html-community/review-queue.ts';

const id = z.string().min(1).max(128);
const callback = z.object({
  schema: z.literal('2.0'),
  header: z.object({ event_type: z.literal('card.action.trigger'), event_id: id, app_id: id, token: id }),
  event: z.object({
    operator: z.object({ open_id: id }),
    context: z.object({ open_message_id: id, open_chat_id: id }),
    action: z.object({ tag: z.literal('button'), value: z.object({
      submissionId: id, version: z.string().regex(/^[a-f0-9]{64}$/),
      fromApproved: z.literal(true).optional(),
      decision: z.enum(['approved', 'rejected', 'taken_down', 'refresh']),
    }) }),
  }),
});
const envelope = z.object({ encrypt: z.string() }).strict();
const challenge = z.object({ type: z.literal('url_verification'), challenge: id, token: id }).strict();

function equal(a: string, b: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const nsPerMs = 1_000_000n;
const callbackWindowNs = 300_000n * nsPerMs;

// Go Time.String uses the numeric offset for wall time. The monotonic reading is process-local.
function goCallbackTimeNs(timestamp: string): bigint | null {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{0,8}[1-9]))? ([+-])(\d{2})(\d{2}) (\S+)(?: m=(\S+))?$/.exec(timestamp);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const [fraction = '', sign, offsetHour, offsetMinute, zone, reading] = match.slice(7);
  if (!/^[A-Z]{2,5}$/.test(zone)) {
    const offsetText = sign + offsetHour + offsetMinute;
    if (zone !== offsetText && !(offsetMinute === '00' && zone === sign + offsetHour)) return null;
  }
  if (reading !== undefined) {
    // Time.String prints a signed int64 nanosecond count with exactly nine fractional digits.
    if (!/^[+-](?:0|[1-9]\d{0,9})\.\d{9}$/.test(reading) || reading === '-0.000000000') return null;
    const ns = BigInt(reading.replace('.', ''));
    if (BigInt.asIntN(64, ns) !== ns) return null;
  }
  if (hour > 23 || minute > 59 || second > 59 || Number(offsetHour) > 23 || Number(offsetMinute) > 59) return null;
  const wall = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day) return null;
  const offset = (sign === '-' ? -1 : 1) * (Number(offsetHour) * 60 + Number(offsetMinute));
  return BigInt(wall.getTime() - offset * 60_000) * nsPerMs + BigInt(fraction.padEnd(9, '0'));
}

function callbackTime(timestamp: string): bigint | null {
  if (/^\d{10}$/.test(timestamp)) return BigInt(timestamp) * 1_000_000_000n;
  if (/^\d{4}-/.test(timestamp)) return goCallbackTimeNs(timestamp);
  // The Lark Go card sample uses an RFC 850 date with CST (Beijing, UTC+8).
  const match = /^([A-Z][a-z]+), (\d{2})-([A-Z][a-z]{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d) CST$/.exec(timestamp);
  if (!match) return null;
  const [, weekday, day, month, year, hour, minute, second] = match;
  const monthIndex = months.indexOf(month);
  if (monthIndex < 0) return null;
  // Check the local calendar before applying the offset. Date.UTC normalizes invalid dates.
  const local = new Date(Date.UTC(2000 + Number(year), monthIndex, Number(day), Number(hour), Number(minute), Number(second)));
  if (local.getUTCDate() !== Number(day) || weekdays[local.getUTCDay()] !== weekday) return null;
  return BigInt(local.getTime() - 8 * 60 * 60 * 1000) * nsPerMs;
}

function timestampFormat(value: string) {
  if (!value) return 'empty';
  if (/^\d{10}$/.test(value)) return 'digits_10';
  if (/^\d{13}$/.test(value)) return 'digits_13';
  if (/^\d{16}$/.test(value)) return 'digits_16';
  if (/^\d{19}$/.test(value)) return 'digits_19';
  if (/^[A-Za-z]+, \d{1,2}-[A-Za-z]+-\d{2,4} /.test(value)) {
    return callbackTime(value) === null ? 'rfc850_like' : 'rfc850_cst';
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return 'iso8601_like';
  const zone = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)? [+-]\d{4} (\S+)/.exec(value)?.[1];
  if (zone) {
    const monotonic = / m=[+-]/.test(value);
    if (/^[+-]\d{2}(?:\d{2})?$/.test(zone)) {
      return monotonic ? 'datetime_offset_monotonic_numeric_zone' : 'datetime_offset_numeric_zone';
    }
    if (/^[A-Z]{2,5}$/.test(zone)) {
      return monotonic ? 'datetime_offset_monotonic_alpha_zone' : 'datetime_offset_alpha_zone';
    }
    return monotonic ? 'datetime_offset_monotonic_other_zone' : 'datetime_offset_other_zone';
  }
  if (/^[A-Za-z]+, \d{1,2} [A-Za-z]+ \d{4} /.test(value)) return 'rfc1123_like';
  return 'other';
}

function signatureFormat(value: string) {
  if (!value) return 'empty';
  if (/^[a-f\d]{40}$/i.test(value)) return 'hex_40';
  if (/^[a-f\d]{64}$/i.test(value)) return 'hex_64';
  if (value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) return 'base64_like';
  return 'other';
}

type Rejection =
  | 'bad_nonce' | 'bad_timestamp' | 'expired_timestamp' | 'bad_signature' | 'missing_signature'
  | 'bad_envelope' | 'decrypt_failed' | 'bad_payload' | 'bad_shape' | 'token' | 'app' | 'chat';

function decode(headers: Headers, body: Buffer, key: string): Rejection | { nonce: string | null; payload: unknown } {
  const timestamp = headers.get('X-Lark-Request-Timestamp') ?? '';
  const signature = headers.get('X-Lark-Signature');
  let nonce: string | null = null;
  if (signature !== null) {
    nonce = headers.get('X-Lark-Request-Nonce');
    if (!nonce || nonce.length > 128) return 'bad_nonce';
    const digest = createHash('sha256').update(timestamp).update(nonce).update(key).update(body).digest('hex');
    if (!equal(signature, digest)) return 'bad_signature';
    const time = callbackTime(timestamp);
    if (time === null) return 'bad_timestamp';
    const age = BigInt(Date.now()) * nsPerMs - time;
    if (age < -callbackWindowNs || age > callbackWindowNs) return 'expired_timestamp';
  }
  const { encrypt } = envelope.parse(JSON.parse(body.toString('utf8')));
  const bytes = Buffer.from(encrypt, 'base64');
  if (bytes.length < 32 || bytes.length % 16 || bytes.toString('base64') !== encrypt) return 'bad_envelope';
  let decoded: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-cbc', createHash('sha256').update(key).digest(), bytes.subarray(0, 16));
    decoded = Buffer.concat([decipher.update(bytes.subarray(16)), decipher.final()]);
  } catch {
    return 'decrypt_failed';
  }
  try {
    return { nonce, payload: JSON.parse(decoded.toString('utf8')) as unknown };
  } catch {
    return 'bad_payload';
  }
}

type Apply = (input: ReviewAction) => ReturnType<typeof applyReviewAction>;

export function createFeishuReviewRoutes(config: ReviewConfig, apply: Apply, logger: Pick<Logger, 'warn'> = createLogger()) {
  const app = new Hono();
  const settings = reviewSettings(config);
  if (!settings) return app;
  const warn = (reason: 'reviewer' | 'expired' | 'processed' | 'invalid' | 'replay' | 'processing_error') =>
    logger.warn('html_review_callback_rejected', { reason });
  // Observe the final result even when the response deadline wins the race.
  const applyWithDiagnostics = async (input: ReviewAction) => {
    try {
      const status = await apply(input);
      if (status === 'expired' || status === 'processed' || status === 'invalid' || status === 'replay') warn(status);
      return status;
    } catch (error) {
      if (error instanceof HtmlCommunityError && error.code === 'REVIEWER_NOT_ALLOWED') {
        warn('reviewer');
        return 'denied' as const;
      }
      warn('processing_error');
      throw error;
    }
  };
  app.post('/feishu', bodyLimit({ maxSize: 64 * 1024 }), async c => {
    let body: Buffer;
    const reject = (reason: Rejection, fields?: string[]) => {
      const timestamp = c.req.header('X-Lark-Request-Timestamp') ?? '';
      if (reason === 'bad_signature') {
        // Legacy card signatures are diagnostic only. They never authorize a callback.
        const signature = c.req.header('X-Lark-Signature') ?? '';
        const nonce = c.req.header('X-Lark-Request-Nonce') ?? '';
        const legacy = createHash('sha1').update(timestamp).update(nonce).update(settings.token).update(body).digest('hex');
        logger.warn('html_review_callback_rejected', {
          reason, timestampFormat: timestampFormat(timestamp), signatureFormat: signatureFormat(signature),
          legacySignatureMatched: equal(signature, legacy),
        });
      } else if (reason === 'bad_timestamp' || reason === 'expired_timestamp') {
        logger.warn('html_review_callback_rejected', { reason, timestampFormat: timestampFormat(timestamp) });
      } else {
        logger.warn('html_review_callback_rejected', fields?.length ? { reason, fields } : { reason });
      }
      return c.body(null, 403);
    };
    let request: ReturnType<typeof decode>;
    try {
      body = Buffer.from(await c.req.arrayBuffer());
      request = decode(c.req.raw.headers, body, settings.encryptKey);
    } catch {
      return reject('bad_envelope');
    }
    if (typeof request === 'string') return reject(request);
    // Only static schema paths are safe. Zod reports missing literals as invalid_value.
    const badShape = (error: z.ZodError) => reject('bad_shape', error.issues.flatMap(issue => {
      if (!issue.path.length) return [];
      if (issue.code === 'invalid_value') {
        const field = issue.path.reduce<unknown>((value, key) =>
          value && typeof value === 'object' ? Reflect.get(value, key) : undefined, request.payload);
        if (typeof field === 'string') return [];
      } else if (issue.code !== 'invalid_type') return [];
      return [issue.path.join('.')];
    }));
    if (request.payload && typeof request.payload === 'object' && 'type' in request.payload) {
      const verification = challenge.safeParse(request.payload);
      if (!verification.success) return badShape(verification.error);
      if (!equal(verification.data.token, settings.token)) return reject('token');
      return c.json({ challenge: verification.data.challenge });
    }
    if (!request.nonce) return reject('missing_signature');
    const parsed = callback.safeParse(request.payload);
    if (!parsed.success) return badShape(parsed.error);
    const { event, header } = parsed.data;
    if (!equal(header.token, settings.token)) return reject('token');
    if (header.app_id !== settings.appId) return reject('app');
    if (event.context.open_chat_id !== settings.chatId) return reject('chat');
    const actorId = event.operator.open_id;
    if (!settings.reviewers.has(actorId)) {
      warn('reviewer');
      return c.json({ toast: { type: 'error', content: reviewCopy.denied } });
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      const action = applyWithDiagnostics({
        ...event.action.value, actorId, messageId: event.context.open_message_id,
        eventId: header.event_id, nonce: request.nonce,
      });
      const status = await Promise.race([action, new Promise<'pending'>(resolve => {
        timer = setTimeout(() => resolve('pending'), 2200);
      })]);
      if (status === 'denied') return c.json({ toast: { type: 'error', content: reviewCopy.denied } });
      if (status === 'refresh') return c.json({ toast: { type: 'info', content: reviewCopy.refreshing } });
      if (status === 'accepted') return c.json({ toast: { type: 'success', content: reviewCopy.accepted } });
      if (status === 'pending') return c.json({ toast: { type: 'info', content: reviewCopy.pending } });
      if (status === 'processed') return c.json({ toast: { type: 'info', content: reviewCopy.processed } });
      return c.json({ toast: { type: 'error', content: status === 'expired' ? reviewCopy.expired : reviewCopy.invalid } });
    } catch {
      return c.json({ toast: { type: 'error', content: reviewCopy.unavailable } });
    } finally {
      clearTimeout(timer);
    }
  });
  return app;
}
