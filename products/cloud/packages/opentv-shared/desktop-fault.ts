// Never forward stack text, user-supplied error names or exception messages over IPC.
const names = ['TypeError', 'SyntaxError', 'RangeError', 'ReferenceError', 'AbortError', 'ChunkLoadError', 'URIError'];
export const rendererFaults = ['route_boundary', 'window_error', 'unhandled_rejection'] as const;
export const sidecarFaults = ['startup_failed', 'uncaught_exception', 'unhandled_rejection'] as const;

export interface Location {
  file: string;
  line: number;
  column: number;
}

export function faultSummary(error: unknown) {
  const locations: Location[] = [];
  let name = 'Error';
  try {
    if (error instanceof Error) {
      if (names.includes(error.name)) name = error.name;
      for (const frame of error.stack?.slice(0, 16000).split('\n').slice(1) ?? []) {
        const match = /[/\\]([\w.-]{1,128}\.[cm]?js):(\d{1,8}):(\d{1,8})\)?$/.exec(frame);
        if (match && /^\s*at /.test(frame)) {
          locations.push({ file: match[1], line: Number(match[2]), column: Number(match[3]) });
          if (locations.length === 20) break;
        }
      }
    }
  } catch { /* Exotic thrown values may have hostile accessors. */ }
  return { name, locations };
}

export type Fault = ReturnType<typeof faultSummary>;

export function validatedFault(value: unknown, ids: Record<string, string>): Fault {
  const raw = value as Partial<Fault> | undefined;
  const name = raw?.name && names.includes(raw.name) ? raw.name : 'Error';
  const locations: Location[] = [];
  if (Array.isArray(raw?.locations)) {
    for (const item of raw.locations.slice(0, 20)) {
      if (typeof item?.file === 'string' && Object.hasOwn(ids, item.file) &&
          Number.isSafeInteger(item.line) && Number.isSafeInteger(item.column) &&
          item.line > 0 && item.column > 0) {
        locations.push({ file: item.file, line: item.line, column: item.column });
      }
    }
  }
  return { name, locations };
}
