function resolveMediaUrl(videoUrl: string): string {
  if (typeof window === 'undefined' || !window.location?.href) return videoUrl;
  try {
    return new URL(videoUrl, window.location.href).href;
  } catch {
    return videoUrl;
  }
}

function abortReason(signal: AbortSignal): unknown {
  return 'reason' in signal && signal.reason !== undefined
    ? signal.reason
    : new Error('Timed out while reading the video last frame.');
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortReason(signal);
}

function raceWithAbort<T>(signal: AbortSignal, promise: Promise<T>): Promise<T> {
  throwIfAborted(signal);
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  promise.catch(() => {});
  return Promise.race([promise, aborted]).finally(() => {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  });
}

function emptyDisposedResponse(): Response {
  return new Response(new ReadableStream({ start(controller) { controller.close(); } }), { status: 206 });
}

function createAbortLinkedFetch(
  decodeSignal: AbortSignal,
  isDisposed: () => boolean,
  onFetchError: (error: unknown) => void,
): typeof fetch {
  return async (input, init) => {
    const inner = init?.signal;
    const linked = new AbortController();
    const cleanup = () => {
      decodeSignal.removeEventListener('abort', abortFromDecode);
      inner?.removeEventListener('abort', abortFromInner);
    };
    const abortFromDecode = () => {
      cleanup();
      linked.abort(abortReason(decodeSignal));
    };
    const abortFromInner = () => {
      cleanup();
      linked.abort(inner ? abortReason(inner) : undefined);
    };
    if (decodeSignal.aborted) linked.abort(abortReason(decodeSignal));
    else if (inner?.aborted) linked.abort(abortReason(inner));
    else {
      decodeSignal.addEventListener('abort', abortFromDecode, { once: true });
      inner?.addEventListener('abort', abortFromInner, { once: true });
    }

    const isInnerNormalCancel = () => Boolean(inner?.aborted && !decodeSignal.aborted);

    let response: Response;
    try {
      response = await globalThis.fetch(input, { ...init, signal: linked.signal });
    } catch (error) {
      cleanup();
      if (!isDisposed() && !isInnerNormalCancel()) {
        onFetchError(error);
      }
      // Mediabunny's ReadOrchestrator rethrows rejections from background prefetch workers
      // that have no pending slices; return an empty 206 so the disposed/aborted worker exits cleanly.
      return emptyDisposedResponse();
    }

    if (!response.ok) {
      cleanup();
      void response.body?.cancel().catch(() => {});
      if (!isDisposed() && !isInnerNormalCancel()) {
        onFetchError(new Error(`HTTP ${response.status} while fetching video for last-frame capture.`));
      }
      return emptyDisposedResponse();
    }

    if (!response.body) {
      cleanup();
      return response;
    }

    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            cleanup();
            controller.close();
          } else {
            controller.enqueue(value);
          }
        } catch (error) {
          cleanup();
          if (!isDisposed() && !isInnerNormalCancel()) {
            onFetchError(error);
          }
          controller.close();
        }
      },
      cancel(reason) {
        cleanup();
        return reader.cancel(reason);
      },
    });
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

type IsobmffEditListResult =
  | { kind: 'unbounded' }
  | { kind: 'query'; timestamp: number }
  | { kind: 'unsupported' };

type IsobmffFileSlice = {
  bytes: Uint8Array;
  offset: number;
  start: number;
  end: number;
};

type IsobmffInternalTrack = {
  id: number;
  timescale?: number;
  demuxer?: {
    movieTimescale?: number;
    moovSlice?: IsobmffFileSlice | null;
  };
};

function readBoxAt(view: DataView, bytes: Uint8Array, offset: number, limit: number) {
  if (offset + 8 > limit) return null;
  const rawSize = view.getUint32(offset);
  const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
  let headerSize = 8;
  let totalSize = rawSize;
  if (rawSize === 1) {
    if (offset + 16 > limit) return null;
    headerSize = 16;
    totalSize = view.getUint32(offset + 8) * 0x100000000 + view.getUint32(offset + 12);
  } else if (rawSize === 0) {
    totalSize = limit - offset;
  }
  if (!Number.isSafeInteger(totalSize) || totalSize < headerSize) return null;
  const end = Math.min(limit, offset + totalSize);
  return { type, contentStart: offset + headerSize, end };
}

function parseElstBox(
  view: DataView,
  start: number,
  end: number,
  movieTimescale: number,
  trackTimescale: number,
): IsobmffEditListResult {
  if (start + 8 > end) return { kind: 'unsupported' };
  const version = view.getUint8(start);
  if (version !== 0 && version !== 1) return { kind: 'unsupported' };
  const entryCount = view.getUint32(start + 4);
  if (entryCount === 0) return { kind: 'unbounded' };
  const entrySize = version === 1 ? 20 : 12;
  let pos = start + 8;
  let activeDuration: bigint | null = null;
  let unboundedMedia = false;

  for (let i = 0; i < entryCount; i += 1) {
    if (pos + entrySize > end) return { kind: 'unsupported' };
    const segmentDuration = version === 1
      ? (BigInt(view.getUint32(pos)) << 32n) | BigInt(view.getUint32(pos + 4))
      : BigInt(view.getUint32(pos));
    const mediaTime = version === 1
      ? (BigInt(view.getInt32(pos + 8)) << 32n) | BigInt(view.getUint32(pos + 12))
      : BigInt(view.getInt32(pos + 4));
    const mediaRate = view.getUint32(pos + (version === 1 ? 16 : 8));
    pos += entrySize;

    if (mediaTime === -1n) {
      if (segmentDuration === 0n) continue;
      // Mediabunny rounds empty edit dwell onto the track timescale, which can drift past
      // the movie-timescale trim boundary; delegate tracks with leading dwell to native <video>.
      return { kind: 'unsupported' };
    }
    if (mediaRate !== 0x00010000 || activeDuration !== null || unboundedMedia) {
      return { kind: 'unsupported' };
    }
    if (segmentDuration === 0n) {
      // Mediabunny ignores segmentDuration === 0 entries, so only an unshifted 0-offset entry is safe.
      if (mediaTime !== 0n) return { kind: 'unsupported' };
      unboundedMedia = true;
    } else {
      activeDuration = segmentDuration;
    }
  }

  if (unboundedMedia) return { kind: 'unbounded' };
  if (activeDuration === null || activeDuration <= 0n) return { kind: 'unsupported' };
  if (!Number.isSafeInteger(movieTimescale) || !Number.isSafeInteger(trackTimescale) || trackTimescale <= 0) {
    return { kind: 'unsupported' };
  }
  // Exact largest integer track tick k strictly before activeDuration / movieTimescale:
  // k / trackTimescale < activeDuration / movieTimescale  <=>  k <= floor((activeDuration * trackTimescale - 1) / movieTimescale)
  const lastTick = (activeDuration * BigInt(trackTimescale) - 1n) / BigInt(movieTimescale);
  if (lastTick < 0n || lastTick > BigInt(Number.MAX_SAFE_INTEGER)) return { kind: 'unsupported' };
  const timestamp = Number(lastTick) / trackTimescale;
  return Number.isFinite(timestamp) && timestamp >= 0
    ? { kind: 'query', timestamp }
    : { kind: 'unsupported' };
}

function inspectIsobmffEditListEnd(track: unknown): IsobmffEditListResult {
  const internal = (track as { _backing?: { internalTrack?: IsobmffInternalTrack } })?._backing?.internalTrack;
  const demuxer = internal?.demuxer;
  const moovSlice = demuxer?.moovSlice;
  const movieTimescale = demuxer?.movieTimescale ?? 0;
  if (!internal || !moovSlice || !(movieTimescale > 0)) return { kind: 'unbounded' };

  const sliceStart = moovSlice.start - moovSlice.offset;
  const sliceEnd = moovSlice.end - moovSlice.offset;
  if (sliceStart < 0 || sliceEnd > moovSlice.bytes.byteLength || sliceStart >= sliceEnd) {
    return { kind: 'unbounded' };
  }
  const moovBytes = moovSlice.bytes.subarray(sliceStart, sliceEnd);
  const view = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);

  for (let pos = 0; pos + 8 <= moovBytes.byteLength;) {
    const box = readBoxAt(view, moovBytes, pos, moovBytes.byteLength);
    if (!box) break;
    pos = box.end;
    if (box.type !== 'trak') continue;

    let trackId: number | null = null;
    let hasReflectedMatrix = false;
    let elstBounds: { start: number; end: number } | null = null;
    for (let tPos = box.contentStart; tPos + 8 <= box.end;) {
      const child = readBoxAt(view, moovBytes, tPos, box.end);
      if (!child) break;
      tPos = child.end;
      if (child.type === 'tkhd' && child.contentStart + 16 <= child.end) {
        const version = view.getUint8(child.contentStart);
        const idOffset = child.contentStart + (version === 1 ? 20 : 12);
        if (idOffset + 4 <= child.end) trackId = view.getUint32(idOffset);
        const matrixOffset = child.contentStart + (version === 1 ? 52 : 40);
        if (matrixOffset + 20 <= child.end) {
          const a = view.getInt32(matrixOffset) / 65536;
          const b = view.getInt32(matrixOffset + 4) / 65536;
          const c = view.getInt32(matrixOffset + 12) / 65536;
          const d = view.getInt32(matrixOffset + 16) / 65536;
          if (a * d - b * c < 0) hasReflectedMatrix = true;
        }
      } else if (child.type === 'edts') {
        for (let ePos = child.contentStart; ePos + 8 <= child.end;) {
          const edtsChild = readBoxAt(view, moovBytes, ePos, child.end);
          if (!edtsChild) break;
          ePos = edtsChild.end;
          if (edtsChild.type === 'elst') {
            elstBounds = { start: edtsChild.contentStart, end: edtsChild.end };
            break;
          }
        }
      }
    }

    if (trackId !== internal.id) continue;
    // Mediabunny reduces reflected display matrices (negative determinant) to pure rotation;
    // delegate mirrored tracks to native <video> so orientation matches playback.
    if (hasReflectedMatrix) return { kind: 'unsupported' };
    if (!elstBounds) return { kind: 'unbounded' };
    return parseElstBox(view, elstBounds.start, elstBounds.end, movieTimescale, internal.timescale ?? 0);
  }
  return { kind: 'unbounded' };
}

function disposeInputSafely(input: { dispose(): void; _demuxerPromise?: Promise<{ dispose(): void }> | null }): void {
  // Mediabunny 1.45.3 Input.dispose() calls `this._demuxerPromise?.then(d => d.dispose())`
  // without a rejection handler, causing an unhandledrejection when probing fails.
  const demuxerPromise = input._demuxerPromise;
  if (demuxerPromise) {
    input._demuxerPromise = null;
    void demuxerPromise.then(demuxer => demuxer.dispose(), () => {});
  }
  input.dispose();
}

async function decodeLastCanvas(videoUrl: string, signal: AbortSignal) {
  const { ALL_FORMATS, CanvasSink, Input, UrlSource } = await raceWithAbort(signal, import('mediabunny'));
  throwIfAborted(signal);
  const decodeController = new AbortController();
  let disposed = false;
  let rejectFetchError!: (error: unknown) => void;
  const fetchFailed = new Promise<never>((_, reject) => {
    rejectFetchError = reject;
  });
  fetchFailed.catch(() => {});

  let input: InstanceType<typeof Input> | undefined;
  const teardown = () => {
    if (disposed) return;
    disposed = true;
    if (input) {
      disposeInputSafely(input as unknown as { dispose(): void; _demuxerPromise?: Promise<{ dispose(): void }> | null });
    }
    decodeController.abort(signal.aborted ? abortReason(signal) : new Error('Video frame decode finished.'));
  };

  input = new Input({
    formats: ALL_FORMATS,
    source: new UrlSource(resolveMediaUrl(videoUrl), {
      fetchFn: createAbortLinkedFetch(decodeController.signal, () => disposed, (error) => {
        teardown();
        rejectFetchError(error);
      }),
      getRetryDelay: () => null,
    }),
  });
  const onAbort = () => teardown();
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const work = (async () => {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !await track.canDecode()) return null;
      const editEnd = inspectIsobmffEditListEnd(track);
      if (editEnd.kind === 'unsupported') return null;
      // CanvasSink selects the last presentation timestamp <= the query and flushes the decoder.
      // For edit-list trimmed MP4s, query the exact last track-timescale tick strictly before
      // the presentation end so trimmed tail samples are excluded without skipping tight boundary frames.
      const queryTime = editEnd.kind === 'query' ? editEnd.timestamp : Infinity;
      const frame = await new CanvasSink(track).getCanvas(queryTime);
      if (!frame || !frame.canvas.width || !frame.canvas.height) return null;
      if (frame.timestamp < 0 && frame.timestamp + frame.duration <= 0) return null;
      return frame.canvas;
    })();
    work.catch(() => {});
    return await raceWithAbort(signal, Promise.race([work, fetchFailed]));
  } finally {
    signal.removeEventListener('abort', onAbort);
    teardown();
  }
}

async function nativeLastCanvas(videoUrl: string, signal: AbortSignal) {
  throwIfAborted(signal);
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';

  let onAbort: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let started = false;
      let seeking = false;
      let playing = false;
      let probedInfiniteEof = false;
      let probingInfiniteEof = false;
      const done = (error?: unknown) => {
        if (settled) return;
        settled = true;
        if (error !== undefined) reject(error);
        else resolve();
      };
      onAbort = () => done(abortReason(signal));
      signal.addEventListener('abort', onAbort, { once: true });

      const finishWhenReady = () => {
        if (video.readyState >= 2) done();
        else video.onloadeddata = () => done();
      };
      const canSeekTo = (target: number) => {
        const ranges = video.seekable;
        if (!ranges || !ranges.length) return false;
        for (let i = 0; i < ranges.length; i += 1) {
          if (ranges.start(i) <= target && ranges.end(i) >= target) return true;
        }
        return false;
      };
      const playToEnd = () => {
        if (playing || settled) return;
        playing = true;
        video.oncanplaythrough = null;
        if (video.ended) { finishWhenReady(); return; }
        Promise.resolve(video.play()).then(
          () => { if (video.ended) finishWhenReady(); },
          (error) => {
            playing = false;
            if (signal.aborted) { done(abortReason(signal)); return; }
            if (video.ended) { finishWhenReady(); return; }
            if (seeking) return;
            // Keep progress/durationchange listeners alive when duration is finite or autoplay
            // was blocked so EOF seek/probe can still succeed once seekable ranges appear.
            const isAutoplayBlocked = Boolean(
              error && typeof error === 'object' && 'name' in error
              && (error as { name?: unknown }).name === 'NotAllowedError',
            );
            if ((Number.isFinite(video.duration) && video.duration > 0) || isAutoplayBlocked) return;
            done(error);
          },
        );
      };
      const seekToTarget = (target: number) => {
        if (seeking || settled) return;
        seeking = true;
        video.onprogress = video.oncanplaythrough = video.ondurationchange = null;
        if (playing) {
          video.pause();
          playing = false;
        }
        if (!video.seeking && (video.ended || video.currentTime >= target)) {
          finishWhenReady();
          return;
        }
        video.onseeked = finishWhenReady;
        video.currentTime = target;
      };
      const probeInfiniteEof = () => {
        if (probedInfiniteEof || settled || seeking) return;
        probedInfiniteEof = true;
        probingInfiniteEof = true;
        video.onseeked = () => {
          probingInfiniteEof = false;
          video.onseeked = null;
          if (settled || seeking) return;
          if (Number.isFinite(video.duration) && video.duration > 0) {
            trySeekToEnd();
            return;
          }
          if (video.ended) { finishWhenReady(); return; }
          playToEnd();
        };
        video.currentTime = 1e7;
      };
      const trySeekToEnd = () => {
        if (settled || seeking || probingInfiniteEof) return;
        if (video.ended) { finishWhenReady(); return; }
        const duration = video.duration;
        if (!Number.isFinite(duration) || duration <= 0) {
          if (duration === Number.POSITIVE_INFINITY && video.seekable?.length > 0) {
            probeInfiniteEof();
            return;
          }
          playToEnd();
          return;
        }
        // Seek directly to EOF (duration) rather than subtracting a fixed epsilon, so even
        // sub-millisecond VFR final frames are preserved while detached <video> paints the end frame.
        const target = duration;
        if (!canSeekTo(target)) {
          // Wait for seekable ranges to include target rather than seeking into an unseekable region.
          return;
        }
        seekToTarget(target);
      };
      const start = () => {
        if (started || settled) return;
        started = true;
        video.onprogress = trySeekToEnd;
        video.ondurationchange = trySeekToEnd;
        video.oncanplaythrough = () => {
          trySeekToEnd();
          if (!seeking && !probingInfiniteEof && !settled) playToEnd();
        };
        trySeekToEnd();
      };

      video.onerror = () => done(new Error('Could not decode video for frame extraction.'));
      video.onended = finishWhenReady;
      video.onloadedmetadata = start;
      video.src = videoUrl;
      video.load();
      if (video.readyState >= 1) start();
    });
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    if (!canvas.width || !canvas.height) throw new Error('Video dimensions are unavailable for last-frame capture.');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is unavailable.');
    ctx.drawImage(video, 0, 0);
    return canvas;
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
    video.onloadedmetadata = video.onloadeddata = video.onprogress = video.ondurationchange = video.oncanplaythrough = video.onseeked = video.onended = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}

/** Capture the last presented video sample for First-Frame generation. */
export async function captureVideoLastFrame(videoUrl: string, assetName: string, timeoutMs = 12000): Promise<File> {
  const controller = new AbortController();
  const timeoutError = new Error('Timed out while reading the video last frame.');
  const timer = globalThis.setTimeout(() => controller.abort(timeoutError), timeoutMs);
  try {
    return await raceWithAbort(controller.signal, (async () => {
      // The native player can decode some containers and codecs unavailable to WebCodecs.
      const decoded = typeof VideoDecoder === 'undefined'
        ? null
        : await decodeLastCanvas(videoUrl, controller.signal).catch(() => null);
      throwIfAborted(controller.signal);
      const canvas = decoded ?? await nativeLastCanvas(videoUrl, controller.signal);
      const blob = await raceWithAbort(
        controller.signal,
        'toBlob' in canvas
          ? new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92))
          : canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 }),
      );
      throwIfAborted(controller.signal);
      if (!blob) throw new Error('Could not encode the extracted video frame.');
      const base = assetName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'video';
      return new File([blob], `${base}-last-frame.jpg`, { type: 'image/jpeg' });
    })());
  } finally {
    globalThis.clearTimeout(timer);
  }
}
