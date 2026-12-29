import { ToolInputError } from './tool-input-error.ts';

export function sliceUtf8TextFile(file: { path: string; content: string }, offset?: number, length?: number) {
  if (offset === undefined && length === undefined) return file;
  const buf = Buffer.from(file.content, 'utf8');
  const start = offset ?? 0;
  const maxBytes = length ?? 65536;
  if (start > buf.length) {
    throw new ToolInputError(`INVALID_FILE_OFFSET: offset ${start} exceeds file length ${buf.length}`, 'offset', 'out_of_range');
  }
  if (start < buf.length && (buf[start] & 0xc0) === 0x80) {
    throw new ToolInputError(`INVALID_UTF8_OFFSET: offset ${start} splits a multi-byte UTF-8 sequence`, 'offset', 'invalid_format');
  }
  let end = Math.min(buf.length, start + maxBytes);
  while (end < buf.length && end > start && (buf[end] & 0xc0) === 0x80) end--;
  if (end === start && start < buf.length) {
    throw new ToolInputError('READ_WINDOW_TOO_SMALL: length is smaller than one UTF-8 character', 'length', 'out_of_range');
  }
  return {
    path: file.path,
    content: new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(start, end)),
    offset: start,
    bytes: end - start,
    totalBytes: buf.length,
    nextOffset: end < buf.length ? end : null,
  };
}
