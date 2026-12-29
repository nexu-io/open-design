import type { ExportFailure } from '../tracking/tool-fields.ts';

export const INVALID_PROJECT_MESSAGE = 'Export stopped because the project is invalid. Fix the composition before exporting again.';

type RenderFailureReason = NonNullable<ExportFailure['renderReason']>;

// Hyperframes 0.9.7 emits a terminal @hf-diagnostic on stdout. Only transmit known reason names.
const diagnosticReasons = new Map<string, RenderFailureReason>([
  ['CAPTURE_PROTOCOL_TIMEOUT', 'browser_protocol_timeout'],
  ['CAPTURE_TRANSIENT_BROWSER', 'transient_browser_error'],
  ['CAPTURE_MEMORY_EXHAUSTION', 'memory_exhausted'],
  ['PAGE_ERROR', 'page_error'],
  ['COMPOSITION_ZERO_DURATION', 'zero_duration'],
  ['ENOSPC', 'disk_full'],
  ['EMFILE', 'file_limit'],
]);

export function classifyRenderErrno(code: string | undefined): RenderFailureReason | undefined {
  if (code === 'COMMAND_TIMEOUT' || code === 'ETIMEDOUT') return 'command_timeout';
  if (code === 'ENOSPC') return 'disk_full';
  if (code === 'EMFILE') return 'file_limit';
  if (code === 'ENOMEM') return 'memory_exhausted';
  if (code === 'EACCES' || code === 'EPERM') return 'permission_denied';
  if (code === 'ENOENT') return 'asset_missing';
  return undefined;
}

export function classifyRenderFailure(output: string): RenderFailureReason {
  for (const line of output.split('\n').reverse()) {
    if (!line.startsWith('@hf-diagnostic ') || line.length > 16_384) continue;
    try {
      const diagnostic = JSON.parse(line.slice('@hf-diagnostic '.length));
      if (diagnostic?.operation !== 'render' || diagnostic.version !== 1 || typeof diagnostic.code !== 'string') continue;
      const reason = diagnosticReasons.get(diagnostic.code);
      if (reason) return reason;
      break;
    } catch { /* Non-diagnostic output is still usable on older renderers. */ }
  }
  if (/listen (?:EPERM|EACCES).*?(?:127\.0\.0\.1|::1|localhost)/i.test(output)) return 'local_port_denied';
  if (/Chrome cannot start|Failed to launch (?:the )?browser|Executable doesn't exist|Could not find Chrome|browserType\.launch|No usable sandbox/i.test(output)) return 'browser_start';
  if (/Error while opening encoder|Unknown encoder|Error initializing output stream|ffmpeg exited with code|Conversion failed|Invalid data found when processing input|Unknown pixel format/i.test(output)) return 'encoder';
  if (/\bPage\.captureScreenshot timed out\b/i.test(output)) return 'screenshot_timeout';
  if (/\bnet::ERR_NO_BUFFER_SPACE\b/i.test(output)) return 'socket_buffer_exhausted';
  if (/\b(?:JavaScript heap out of memory|Reached heap limit|ENOMEM|out of memory)\b/i.test(output)) return 'memory_exhausted';
  if (/\bENOSPC\b|No space left on device/i.test(output)) return 'disk_full';
  if (/\b(?:EMFILE|ENFILE)\b|Too many open files/i.test(output)) return 'file_limit';
  if (/\b(?:Navigation timeout|TimeoutError|Runtime\.callFunctionOn timed out|timed out waiting)\b/i.test(output)) return 'browser_protocol_timeout';
  if (/\b(?:Target closed|Target page, context or browser has been closed|Protocol error|Execution context was destroyed|Session closed|Page crashed)\b/i.test(output)) return 'transient_browser_error';
  if (/duration (?:is|must be) (?:0|zero)|\bzero duration\b|\b0 frames\b/i.test(output)) return 'zero_duration';
  if (/composition (?:not found|invalid|error)|index\.html.*(?:not found|ENOENT)|Cannot read composition/i.test(output)) return 'composition_error';
  if (/(?:\bUncaught\b|\b(?:ReferenceError|TypeError|SyntaxError):|\bERR_CONNECTION_REFUSED\b|\bERR_NAME_NOT_RESOLVED\b)/i.test(output)) return 'page_error';
  if (/\b(?:ENOENT|ERR_FILE_NOT_FOUND)\b|Failed to load resource.*404|404 Not Found/i.test(output)) return 'asset_missing';
  if (/\b(?:EACCES|EPERM)\b|Access is denied/i.test(output)) return 'permission_denied';
  return 'unclassified';
}
