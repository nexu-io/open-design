import { types } from "node:util";
import { scripts } from "./build-frames.js";

export interface CodeFrame {
  id: string;
  line: number;
  column: number;
  name: number;
}

const byId = new Map(Object.entries(scripts).map(([file, script]) => [script.id, { file, names: script.names }]));
// The staged adapter lives at node_modules/@open-design/desktop-adapters/dist/telemetry/.
const base = new URL("../../../../../", import.meta.url).href;
const stackGetter = Object.getOwnPropertyDescriptor(new Error(), "stack")?.get;

// V8 CallSites avoid parsing the message, including forged stack lines.
// Never install a permanent stack formatter or forward the Error to the worker.
export function codeFrames(error: unknown): CodeFrame[] {
  const frames: CodeFrame[] = [];
  if (!types.isNativeError(error) || !byId.size) return frames;
  try {
    if (!stackGetter || Object.getOwnPropertyDescriptor(error, "stack")?.get !== stackGetter) return frames;
    const original = Error.prepareStackTrace;
    try {
      Error.prepareStackTrace = (exception, sites) => {
        if (exception === error) for (const site of sites) {
          const file = site.getFileName();
          if (!file?.startsWith(base) || site.isEval() || site.isNative()) continue;
          const key = file.slice(base.length);
          if (!Object.hasOwn(scripts, key)) continue;
          const script = scripts[key]!;
          const line = site.getLineNumber();
          const column = site.getColumnNumber();
          if (!line || !column || line > 1_000_000 || column > 1_000_000) continue;
          frames.push({ id: script.id, line, column, name: script.names.indexOf(site.getFunctionName() ?? "") });
          if (frames.length === 8) break;
        }
        return original(exception, sites);
      };
      stackGetter.call(error);
    } finally { Error.prepareStackTrace = original; }
  } catch {
    // Formatting is best effort. Report only the fixed category on failure.
    frames.length = 0;
  }
  return frames.reverse();
}

export function hasCodeLocation(kind: string): boolean {
  return kind.startsWith("main.") || kind.startsWith("update.");
}

export function frameDetails(kind: string, input?: CodeFrame[]): object {
  if (!hasCodeLocation(kind) || !input?.length || input.length > 8) return {};
  const images = new Map<string, { type: string; code_file: string; debug_id: string }>();
  const frames = [];
  for (const { id, line, column, name } of input) {
    const script = byId.get(id);
    if (!script) continue; // Another build may have replaced the script.
    const { file, names } = script;
    images.set(id, { type: "sourcemap", code_file: file, debug_id: id });
    frames.push({ filename: file, abs_path: file, lineno: line, colno: column, function: names[name] });
  }
  return frames.length ? {
    exception: { values: [{ type: kind, stacktrace: { frames } }] },
    debug_meta: { images: [...images.values()] },
  } : {};
}
