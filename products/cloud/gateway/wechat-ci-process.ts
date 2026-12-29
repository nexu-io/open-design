import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { WechatCiJob, WechatCiResult } from './wechat-ci-worker.ts';
import type { Readable } from 'node:stream';
import { PublishError } from '../shared/wechat-publish.ts';

/** SDK subprocess failures, noisy logs and unhandled rejections cannot reach the daemon. */
export function runWechatCiJob(job: WechatCiJob, options: { workerPath?: string; workerTimeoutMs?: number; cwd?: string; workerEnv?: NodeJS.ProcessEnv } = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const scrubTemp = (message: string) => options.cwd
      ? [options.cwd, options.cwd.replaceAll('\\', '/'), options.cwd.replaceAll('\\', '\\\\')].reduce((text, dir) => text.replaceAll(dir, '[redacted temp path]'), message)
      : message;
    const child = spawn(process.execPath, ['--experimental-strip-types',
      options.workerPath ?? fileURLToPath(new URL('./wechat-ci-worker.ts', import.meta.url))],
    { cwd: options.cwd, env: options.workerEnv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
    let stderr = Buffer.alloc(0), protocol = '';
    let result: WechatCiResult | undefined, failure: Error | undefined;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (!result) return reject(new Error(`WeChat worker exited without a result${stderr.length ? ': ' + scrubTemp(stderr.toString('utf8').slice(-1900)) : ''}`));
      if (result.ok === false) {
        if (result.errCode === 'WECHAT_CI_MISSING') return reject(new PublishError(500, 'WECHAT_CI_MISSING', 'miniprogram-ci could not be loaded'));
        return reject(Object.assign(new Error(scrubTemp(result.message)), { code: result.errCode }));
      }
      resolve(result.data);
    };
    const timer = setTimeout(() => {
      failure = new Error('WeChat did not answer in time');
      child.kill('SIGKILL');
    }, options.workerTimeoutMs ?? 180_000);
    child.on('error', error => { failure = error; finish(); });
    child.on('close', finish);
    // Drain SDK chatter without forwarding potentially sensitive logs or treating them as protocol.
    child.stdout!.on('error', error => { failure = error; child.kill('SIGKILL'); });
    child.stdout!.resume();
    child.stderr!.on('error', error => { failure = error; child.kill('SIGKILL'); });
    child.stderr!.on('data', (chunk: Buffer) => { stderr = Buffer.concat([stderr, chunk]).subarray(-2048); });
    const channel = child.stdio[3] as Readable;
    channel.setEncoding('utf8');
    channel.on('error', error => { failure = error; child.kill('SIGKILL'); });
    channel.on('data', (chunk: string) => {
      if (result || failure) return;
      protocol += chunk;
      const newline = protocol.indexOf('\n');
      if (Buffer.byteLength(protocol) > 64 * 1024) failure = new Error('Invalid WeChat worker result');
      else if (newline >= 0) {
        try {
          const value = JSON.parse(protocol.slice(0, newline));
          if (!value || typeof value.ok !== 'boolean' || (!value.ok && typeof value.message !== 'string')) throw new Error();
          result = value;
        } catch { failure = new Error('Invalid WeChat worker result'); }
      }
      if (result || failure) child.kill('SIGKILL');
    });
    // EPIPE is expected if the child fails before reading the job; close still collects stderr.
    child.stdin!.on('error', () => {});
    child.stdin!.end(JSON.stringify(job));
  });
}
