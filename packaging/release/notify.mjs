import { request } from 'node:https';
import { createHmac } from 'node:crypto';
import { appendFileSync, closeSync, openSync } from 'node:fs';
import { join } from 'node:path';

const events = {
  success: ['安装包可用，更新通道尚未确认', 'green'],
  failure: ['发布复检失败，请暂停更新', 'red'],
  withdrawn: ['版本已撤回，请确认更新通道', 'orange'],
  feed: ['更新清单异常，请暂停扩量', 'red'],
};

export function card({ event, version, target, runId, releaseId }) {
  if (!Object.hasOwn(events, event) || !/^\d+\.\d+\.\d+-beta\.\d+$/.test(version) ||
      !['all', 'darwin-x64', 'darwin-arm64', 'win32-x64'].includes(target) ||
      ![runId, releaseId].every(id => Number.isSafeInteger(id) && id > 0)) throw Error('Invalid release facts');
  const [title, template] = events[event];
  return { msg_type: 'interactive', card: {
    header: { template, title: { tag: 'plain_text', content: 'OpenDesign · ' + title } },
    elements: [{ tag: 'markdown', content: version + ' · ' + target + ' · Release ' + releaseId +
      '\n[查看运行记录](https://github.com/nexu-io/open-design/actions/runs/' + runId + ')' }],
  } };
}

// HTTPS only, without redirects. Bound the response independently of Content-Length.
function postCard(url, { headers, signal, body }) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', headers, signal }, response => {
      const chunks = [];
      let size = 0;
      response.on('error', reject);
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 16384) response.destroy(Error('Oversized webhook response'));
        else chunks.push(chunk);
      });
      response.on('end', () => resolve({ ok: response.statusCode === 200,
        json: () => JSON.parse(Buffer.concat(chunks).toString()) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

// One attempt per event in the first, non-rerunnable release workflow.
// Do not retry ambiguous delivery or expose response bodies or webhook URLs.
export async function notify(facts, env, send = postCard) {
  try {
    const message = card(facts);
    if (env.NEXT_NOTIFY_ENABLED !== 'true') return 'disabled';
    const channel = facts.event === 'success' ? 'RELEASE' : 'ALERT';
    const url = env['NEXT_' + channel + '_WEBHOOK'];
    const secret = env['NEXT_' + channel + '_SIGNING_SECRET'];
    if (!url || !secret) return 'unconfigured';
    if (!/^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-zA-Z0-9-]+$/.test(url)) return 'invalid destination';
    if (env.GITHUB_RUN_ATTEMPT !== '1' || env.GITHUB_REF !== 'refs/heads/next-beta-publish' ||
        env.GITHUB_REPOSITORY !== 'nexu-io/open-design') return 'out of scope';
    const key = ['notice', facts.releaseId, facts.event, facts.target].join('-');
    try { closeSync(openSync(join(env.RUNNER_TEMP, key), 'wx')); }
    catch (err) { if (err.code === 'EEXIST') return 'duplicate'; throw err; }
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = createHmac('sha256', timestamp + '\n' + secret).digest('base64');
    const response = await send(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timestamp, sign, ...message }) });
    if (!response.ok || (await response.json()).code !== 0) return 'rejected';
    return 'sent';
  } catch { return 'delivery failed'; }
}

if (import.meta.main) {
  const { NEXT_NOTIFY_ENABLED, NEXT_RELEASE_WEBHOOK, NEXT_RELEASE_SIGNING_SECRET, NEXT_ALERT_WEBHOOK,
    NEXT_ALERT_SIGNING_SECRET, GITHUB_RUN_ATTEMPT, GITHUB_REF, GITHUB_REPOSITORY, RUNNER_TEMP,
    CHECK_RESULT, RELEASE_VERSION, GITHUB_RUN_ID, DRAFT_ID, GITHUB_STEP_SUMMARY } = process.env;
  const env = { NEXT_NOTIFY_ENABLED, NEXT_RELEASE_WEBHOOK, NEXT_RELEASE_SIGNING_SECRET, NEXT_ALERT_WEBHOOK,
    NEXT_ALERT_SIGNING_SECRET, GITHUB_RUN_ATTEMPT, GITHUB_REF, GITHUB_REPOSITORY, RUNNER_TEMP,
    CHECK_RESULT, RELEASE_VERSION, GITHUB_RUN_ID, DRAFT_ID, GITHUB_STEP_SUMMARY };
  const result = await notify({ event: env.CHECK_RESULT === 'success' ? 'success' : 'failure',
    version: env.RELEASE_VERSION, target: 'all', runId: Number(env.GITHUB_RUN_ID),
    releaseId: Number(env.DRAFT_ID) }, env);
  appendFileSync(env.GITHUB_STEP_SUMMARY, 'Release notification: ' + result + '\n');
  if (!['disabled', 'unconfigured', 'sent'].includes(result)) console.warn('::warning::Notification ' + result);
}
