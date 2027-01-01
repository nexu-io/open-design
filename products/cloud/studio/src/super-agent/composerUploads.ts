import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { captureChatSubmission, type StudioSubmission } from '../motion/chatOwner';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import type { Translate } from '../i18n/I18n';
import { uploadSuperAgentFile } from './superAgentClient';

type MinimalFsEntry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => { readEntries: (success: (entries: MinimalFsEntry[]) => void, error?: (err: unknown) => void) => void };
};

/** A file to upload with its path inside the picked or dropped folder (its name when it was not in one). */
type PendingUpload = { file: File; path: string; submission?: StudioSubmission };
type UploadBatchItemStatus = 'uploaded' | 'failed' | 'skipped';
export type UploadBatchItem = {
  key: string;
  name: string;
  status: UploadBatchItemStatus;
  reason?: string;
  upload?: PendingUpload;
};

/** Files a turn can carry at most; the server refuses more. */
export const MAX_TURN_ATTACHMENTS = 30;
/** How many dropped entries are looked at to count what did not fit. */
const MAX_DROP_SCAN = 2000;

function pendingUploads(input: File[] | FileList, submission = captureChatSubmission()): PendingUpload[] {
  return Array.from(input).map(file => ({
    file, submission,
    path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
  }));
}

/**
 * The files of a drop, folders walked recursively, keeping each file's folder path. Only the first
 * `MAX_TURN_ATTACHMENTS` are read; `skippedNames` records the rest so the user can be told.
 */
export async function collectDroppedFiles(dataTransfer: DataTransfer | null): Promise<{ uploads: PendingUpload[]; skippedNames: string[] }> {
  if (!dataTransfer) return { uploads: [], skippedNames: [] };
  const submission = captureChatSubmission();
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entryGetters = items
    .map(item => (typeof (item as unknown as { webkitGetAsEntry?: () => MinimalFsEntry | null }).webkitGetAsEntry === 'function'
      ? (item as unknown as { webkitGetAsEntry: () => MinimalFsEntry | null }).webkitGetAsEntry()
      : null))
    .filter((entry): entry is MinimalFsEntry => Boolean(entry));

  if (entryGetters.length > 0) {
    const collected: PendingUpload[] = [];
    const skippedNames: string[] = [];
    let scanned = 0;
    const readEntry = async (entry: MinimalFsEntry, prefix = ''): Promise<void> => {
      if (scanned >= MAX_DROP_SCAN) return;
      scanned += 1;
      if (entry.isFile && typeof entry.file === 'function') {
        if (collected.length >= MAX_TURN_ATTACHMENTS) {
          skippedNames.push(prefix ? `${prefix}/${entry.name}` : entry.name);
          return;
        }
        const file = await new Promise<File | null>(resolve => {
          entry.file!(f => resolve(f), () => resolve(null));
        });
        if (file) collected.push({ file, submission, path: prefix ? `${prefix}/${file.name}` : file.name });
        return;
      }
      if (entry.isDirectory && typeof entry.createReader === 'function') {
        const reader = entry.createReader();
        const dirPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        while (scanned < MAX_DROP_SCAN) {
          const batch = await new Promise<MinimalFsEntry[]>(resolve => {
            reader.readEntries(entries => resolve(entries), () => resolve([]));
          });
          if (!batch.length) break;
          for (const child of batch) await readEntry(child, dirPrefix);
        }
      }
    };
    for (const entry of entryGetters) await readEntry(entry);
    if (collected.length > 0 || skippedNames.length > 0) return { uploads: collected, skippedNames };
  }

  const files = dataTransfer.files ? pendingUploads(dataTransfer.files, submission) : [];
  const overflow = files.slice(MAX_TURN_ATTACHMENTS);
  return {
    uploads: files.slice(0, MAX_TURN_ATTACHMENTS),
    skippedNames: overflow.map(item => item.path),
  };
}

type BatchEntry = { upload: PendingUpload; key?: string };
export type UploadRequest =
  | { files: File[] | FileList | null; submission?: StudioSubmission; dropped?: Awaited<ReturnType<typeof collectDroppedFiles>> }
  | { retry: UploadBatchItem[]; targetKey?: string };

export function selectUploads(request: UploadRequest): BatchEntry[] {
  if ('retry' in request) {
    const page = captureChatSubmission(true);
    const retries = new Map<StudioSubmission, StudioSubmission>();
    return request.retry.flatMap(({ key, status, upload }) => {
      if (status !== 'failed' || !upload || (request.targetKey && request.targetKey !== key)) return [];
      const original = upload.submission;
      if (original && (original.session !== page?.session || isKnownCloudGuest())) return [];
      if (!original?.unconfirmed || !original.retryOwner) return [{ key, upload }];
      // Share one new lookup across the selected files without changing automatic retries.
      let submission = retries.get(original);
      if (!submission) {
        submission = { ...original, unconfirmed: false, initial: original.retryOwner() };
        retries.set(original, submission);
      }
      return [{ key, upload: { ...upload, submission } }];
    });
  }
  const files = request.dropped?.uploads ?? (request.files ? pendingUploads(request.files, request.submission) : []);
  return files.map(upload => ({ upload }));
}

export async function uploadBatch(entries: BatchEntry[], options: {
  id: number;
  chatId?: string;
  signal: AbortSignal;
  t: Translate;
  insert: (attachment: SuperAgentResourceAttachment) => void;
}) {
  const { id, chatId, signal, t } = options;
  const added: SuperAgentResourceAttachment[] = [];
  const uploaded: UploadBatchItem[] = [];
  const failed: UploadBatchItem[] = [];
  let uploadedMedia = false;
  let authMessage: string | undefined;
  for (const [index, { upload, key }] of entries.entries()) {
    if (signal.aborted) break;
    const { file, path } = upload;
    try {
      const attachment = await uploadSuperAgentFile(file, path, { chatId, signal, submission: upload.submission });
      if (attachment.kind === 'asset') uploadedMedia = true;
      if (signal.aborted) break;
      added.push(attachment);
      uploaded.push({ key: key ?? `${id}-ok-${index}-${path}`, name: path, status: 'uploaded' });
      options.insert(attachment);
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof Error && 'status' in error && error.status === 401) {
        // Keep unattempted files available for retry without repeating a rejected request.
        authMessage = t('Your session has expired. Sign in again to continue.');
        for (const [offset, pending] of entries.slice(index).entries()) {
          failed.push({ key: pending.key ?? `${id}-fail-${index + offset}-${pending.upload.path}`,
            name: pending.upload.path, status: 'failed', reason: authMessage, upload: pending.upload });
        }
        break;
      }
      const reason = t(error instanceof Error && error.message ? error.message : 'Could not upload file');
      failed.push({ key: key ?? `${id}-fail-${index}-${path}`, name: path, status: 'failed', reason, upload });
    }
  }
  return { added, uploaded, failed, uploadedMedia, authMessage };
}

export function updateUploadReport(previous: UploadBatchItem[], results: UploadBatchItem[]) {
  const changes = new Map(results.map(item => [item.key, item]));
  const updated = previous.map(item => changes.get(item.key) ?? item);
  return updated.some(item => item.status !== 'uploaded') ? updated : [];
}

export function initialUploadReport(
  id: number, failed: UploadBatchItem[], uploaded: UploadBatchItem[], omitted: string[], t: Translate,
): UploadBatchItem[] {
  if (!failed.length && !omitted.length) return [];
  const reason = t('Limit of {max} files reached', { max: MAX_TURN_ATTACHMENTS });
  const skipped = omitted.map((name, idx): UploadBatchItem => ({
    key: `${id}-skip-${idx}-${name}`, name, status: 'skipped', reason,
  }));
  return [...failed, ...skipped, ...uploaded];
}
