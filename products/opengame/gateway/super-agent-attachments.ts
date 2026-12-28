/**
 * Where conversation attachments keep their bytes: files the user uploads in a conversation and the
 * screenshots of preview annotations.
 *
 * The conversation service decides what an attachment is (its ID, name, type and size, recorded next to the
 * conversations); an attachment store only writes and reads the bytes. Locally they stay on the data disk.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceStore } from '../workspace.ts';

/** One attachment file: an uploaded file, or a screenshot saved under a conversation's work directory. */
export type AttachmentFile =
  | { kind: 'upload'; id: string; name: string; relativePath: string }
  | { kind: 'screenshot'; dir: string; id: string; filename: string };

/** Where a stored attachment's bytes are: a server path, or a location in Shelf. */
export type AttachmentLocation = {
  filePath?: string;
  shelf?: { projectId: string; path: string };
};

export interface AttachmentStore {
  write(file: AttachmentFile, body: Buffer, contentType: string): Promise<AttachmentLocation>;
  /** Reads a file written by `write`; `location` is what `write` returned, when it was recorded. */
  read(file: AttachmentFile, location?: AttachmentLocation): Promise<Buffer>;
}

/** The data-disk path of an attachment file, relative to the conversation service's directory. */
function diskPath(file: AttachmentFile): string {
  return file.kind === 'upload' ? `uploads/${file.id}/${file.name}` : `${file.dir}/${file.filename}`;
}

/** Keeps attachment bytes on the data disk, under the conversation service's directory. */
export function diskAttachmentStore(store: WorkspaceStore, root: string): AttachmentStore {
  return {
    async write(file, body) {
      const relative = diskPath(file);
      await mkdir(await store.safePath(path.posix.dirname(relative), root), { recursive: true, mode: 0o700 });
      const filePath = await store.safePath(relative, root);
      await writeFile(filePath, body, { mode: 0o600 });
      return { filePath };
    },
    async read(file) {
      return readFile(await store.safePath(diskPath(file), root));
    },
  };
}
