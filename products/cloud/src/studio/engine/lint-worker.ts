import { parentPort, receiveMessageOnPort, type MessagePort } from 'node:worker_threads';
import { CloudError } from '../../contracts/errors.ts';
import { normalizeVirtualPath } from '../virtual-project-store.ts';
import { lintProjectInMemory, type DisklessLintSummary, type LintReader } from './lint-project.ts';

export interface LintJob {
  files: { path: string; durationSec?: number; codec?: string }[];
  compositionPath?: string;
  port: MessagePort;
  ready: Int32Array;
}

export type LintReply = { result: DisklessLintSummary } | { invalid?: string };

// References need not have conventional extensions. Ask for text on first use
// instead of cloning unrelated documents or guessing which paths lint follows.
// Only the worker waits synchronously, preserving the engine's reader contract.
export function createLintReader({ files, port, ready }: LintJob): LintReader {
  const paths = new Map(files.map(file => [file.path, file]));
  const texts = new Map<string, string | null>();
  return {
    listFiles: () => files,
    exists: path => paths.has(normalizeVirtualPath(path)),
    getBlobMetadata(path) {
      const file = paths.get(normalizeVirtualPath(path));
      return file && (file.durationSec != null || file.codec != null) ? file : null;
    },
    readText(path) {
      const key = normalizeVirtualPath(path);
      if (!texts.has(key)) {
        Atomics.store(ready, 0, 0);
        port.postMessage(key);
        Atomics.wait(ready, 0, 0);
        const reply = receiveMessageOnPort(port);
        if (!reply) throw new Error('Missing lint input');
        texts.set(key, reply.message);
      }
      return texts.get(key) ?? null;
    },
  };
}

parentPort?.on('message', async (job: LintJob) => {
  try {
    const result = await lintProjectInMemory(createLintReader(job), { compositionPath: job.compositionPath });
    parentPort!.postMessage({ result } satisfies LintReply);
  } catch (error) {
    const invalid = error instanceof CloudError && error.code === 'INVALID_ARGUMENT' ? error.message : undefined;
    parentPort!.postMessage({ invalid } satisfies LintReply);
  } finally {
    job.port.close();
  }
});
