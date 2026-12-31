/** A single HTTP byte range, with an exclusive end suitable for Buffer.subarray. */
export function singleByteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  // Multipart or unknown range units can be served as a complete 200 response.
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size, Number(match[2]) + 1) : size;
  if (start >= end) return null;
  return { start, end, contentRange: `bytes ${start}-${end - 1}/${size}` };
}

/** Resolve an in-memory buffer response with HTTP Range / 206 Partial Content headers. */
export function sliceBufferByRange(
  body: Buffer,
  rangeHeader: string | undefined,
  baseHeaders: Record<string, string>,
): { status: 200 | 206 | 416; body: Buffer | null; headers: Record<string, string> } {
  const withRanges = { ...baseHeaders, 'Accept-Ranges': 'bytes' };
  if (rangeHeader) {
    const slice = singleByteRange(rangeHeader, body.byteLength);
    if (slice === null) {
      return {
        status: 416,
        body: null,
        headers: { ...withRanges, 'Content-Range': `bytes */${body.byteLength}`, 'Content-Length': '0' },
      };
    }
    if (slice) {
      const chunk = body.subarray(slice.start, slice.end);
      return {
        status: 206,
        body: chunk,
        headers: { ...withRanges, 'Content-Range': slice.contentRange, 'Content-Length': String(chunk.byteLength) },
      };
    }
  }
  return {
    status: 200,
    body,
    headers: { ...withRanges, 'Content-Length': String(body.byteLength) },
  };
}
