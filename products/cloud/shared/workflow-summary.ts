/**
 * Shared helpers for the internal `opendesign-workflow-summary` sync fence used by Cloud Pilot
 * workflow writeback.
 *
 * Mirrors `shared/super-agent-choice-card.ts`: the harness parses the summary block before turn
 * finalization and strips it from both live streaming snapshots and persisted/rendered chat prose
 * so users never see raw protocol JSON while normal code fences (`json`, `ts`, etc.) stay intact.
 *
 * Uses a single-pass CommonMark-aware line scanner so outer code fences (e.g. ````markdown or ```ts)
 * containing literal examples of `opendesign-workflow-summary` are never corrupted, and closing
 * fences with >= opening backticks never swallow subsequent visible prose.
 */

export const WORKFLOW_SUMMARY_FENCE = 'opendesign-workflow-summary';

const OPENING_FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const SUMMARY_INFO_RE = /^[ \t]*opendesign-workflow-summary(?:[ \t]+(.*)|[ \t]*)$/i;
const TRAILING_PARTIAL_LINE_RE = /^[ \t]*`{3,}[ \t]*([a-zA-Z0-9_-]+)[ \t]*$/;
const TRAILING_BARE_TICKS_RE = /^[ \t]*`{1,4}[ \t]*$/;
const MIDLINE_SUMMARY_START_RE = /(`{3,})[ \t]*opendesign-workflow-summary(?:[ \t]+(.*)|[ \t]*)$/i;
const MIDLINE_PARTIAL_PREFIX_RE = /`{3,}[ \t]*(opendesign-[a-zA-Z0-9_-]*)[ \t]*$/i;

function normalizeStrippedProse(text: string): string {
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function isWorkflowSummaryTagPrefix(rawTag: string): boolean {
  const lower = rawTag.toLowerCase();
  return lower.length > 0 && WORKFLOW_SUMMARY_FENCE.startsWith(lower);
}

function isClosingFenceLine(line: string, char: '`' | '~', minLen: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < minLen) return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== char) return false;
  }
  return true;
}

function splitInlineSummaryTail(rawRest: string, minTicks: number): { body: string; closed: boolean } {
  const rest = rawRest.trim();
  if (!rest) return { body: '', closed: false };
  const closeRe = new RegExp(`\`{${minTicks},}[ \\t]*$`);
  const closed = closeRe.test(rest);
  const withoutClose = closed ? rest.replace(closeRe, '').trim() : rest;
  // Tolerate optional info-string format hint like `json` before inline JSON payload.
  const body = withoutClose.replace(/^json(?=\s*[{[])/i, '').trim();
  return { body, closed };
}

type ScanResult = {
  stripped: string;
  changed: boolean;
  lastSummaryBody: string | null;
};

function scanWorkflowSummaryFences(text: string, options: { stripBareBackticks: boolean }): ScanResult {
  const lines = text.split(/\r?\n/);
  let lastNonBlankIdx = lines.length - 1;
  while (lastNonBlankIdx >= 0 && lines[lastNonBlankIdx].trim() === '') {
    lastNonBlankIdx -= 1;
  }

  const kept: string[] = [];
  let activeFence: { char: '`' | '~'; length: number; isSummary: boolean } | null = null;
  let currentSummaryLines: string[] = [];
  let lastSummaryBody: string | null = null;
  let changed = false;

  const commitSummary = () => {
    const body = currentSummaryLines.join('\n').trim();
    if (body) lastSummaryBody = body;
    currentSummaryLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (activeFence) {
      if (isClosingFenceLine(line, activeFence.char, activeFence.length)) {
        if (activeFence.isSummary) {
          commitSummary();
        } else {
          kept.push(line);
        }
        activeFence = null;
      } else if (activeFence.isSummary) {
        currentSummaryLines.push(line);
      } else {
        kept.push(line);
      }
      continue;
    }

    const fenceMatch = OPENING_FENCE_RE.exec(line);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const char = fence[0] as '`' | '~';
      const rest = fenceMatch[2] ?? '';

      if (char === '`') {
        const summaryInfo = SUMMARY_INFO_RE.exec(rest);
        if (summaryInfo) {
          changed = true;
          const tail = summaryInfo[1] ?? '';
          const inline = splitInlineSummaryTail(tail, fence.length);
          if (inline.closed) {
            if (inline.body) lastSummaryBody = inline.body;
          } else {
            activeFence = { char: '`', length: fence.length, isSummary: true };
            currentSummaryLines = inline.body && /^[{[]/.test(inline.body) ? [inline.body] : [];
          }
          continue;
        }

        if (i === lastNonBlankIdx) {
          const partialMatch = TRAILING_PARTIAL_LINE_RE.exec(line);
          if (partialMatch && isWorkflowSummaryTagPrefix(partialMatch[1])) {
            changed = true;
            continue;
          }
          if (options.stripBareBackticks && TRAILING_BARE_TICKS_RE.test(line)) {
            changed = true;
            continue;
          }
        }

        // Per CommonMark, backtick fence info strings cannot contain backticks (so ```code``` is inline).
        if (!rest.includes('`')) {
          activeFence = { char: '`', length: fence.length, isSummary: false };
        }
        kept.push(line);
        continue;
      }

      activeFence = { char: '~', length: fence.length, isSummary: false };
      kept.push(line);
      continue;
    }

    if (i === lastNonBlankIdx && options.stripBareBackticks && TRAILING_BARE_TICKS_RE.test(line)) {
      changed = true;
      continue;
    }

    // Handle a summary fence appended inline without a preceding newline (e.g. `Done!```opendesign-workflow-summary`).
    const midSummary = MIDLINE_SUMMARY_START_RE.exec(line);
    if (midSummary && midSummary.index > 0) {
      changed = true;
      const prefix = line.slice(0, midSummary.index).trimEnd();
      if (prefix) kept.push(prefix);
      const inline = splitInlineSummaryTail(midSummary[2] ?? '', midSummary[1].length);
      if (inline.closed) {
        if (inline.body) lastSummaryBody = inline.body;
      } else {
        activeFence = { char: '`', length: midSummary[1].length, isSummary: true };
        currentSummaryLines = inline.body && /^[{[]/.test(inline.body) ? [inline.body] : [];
      }
      continue;
    }

    if (i === lastNonBlankIdx) {
      const midPartial = MIDLINE_PARTIAL_PREFIX_RE.exec(line);
      if (midPartial && midPartial.index > 0 && isWorkflowSummaryTagPrefix(midPartial[1])) {
        changed = true;
        const prefix = line.slice(0, midPartial.index).trimEnd();
        if (prefix) kept.push(prefix);
        continue;
      }
    }

    kept.push(line);
  }

  if (activeFence?.isSummary) {
    commitSummary();
  }

  return {
    stripped: changed ? normalizeStrippedProse(kept.join('\n')) : text,
    changed,
    lastSummaryBody,
  };
}

/**
 * Extracts the JSON body of the last top-level `opendesign-workflow-summary` fenced block
 * (complete or unclosed trailing) while ignoring blocks nested inside ordinary code fences.
 */
export function extractLastWorkflowSummaryBody(text: string): string | null {
  if (!text || !text.toLowerCase().includes(WORKFLOW_SUMMARY_FENCE)) return null;
  return scanWorkflowSummaryFences(text, { stripBareBackticks: false }).lastSummaryBody;
}

/**
 * Strips complete, unclosed, and truncated `opendesign-workflow-summary` fenced blocks from finalized or
 * historical assistant messages without touching ordinary markdown code fences.
 */
export function stripWorkflowSummaryFence(text: string): string {
  if (!text || !text.includes('```')) return text;
  return scanWorkflowSummaryFences(text, { stripBareBackticks: false }).stripped;
}

/**
 * Strips complete, unclosed, and actively streaming partial `opendesign-workflow-summary` fences
 * (such as trailing ```` ``` ```` or ```` ```opendesign-work ````) so internal sync JSON never flashes in live chat.
 */
export function stripStreamingWorkflowSummaryFence(text: string): string {
  if (!text || !text.includes('`')) return text;
  return scanWorkflowSummaryFences(text, { stripBareBackticks: true }).stripped;
}

/** Convenience selector for live streaming vs. finalized display sanitization. */
export function stripWorkflowSummaryForDisplay(text: string, streaming: boolean): string {
  return streaming ? stripStreamingWorkflowSummaryFence(text) : stripWorkflowSummaryFence(text);
}
