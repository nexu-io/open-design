/**
 * Shared filename grammar and classifier for Game Studio playtest screenshots.
 * Browser-safe (zero Node built-in imports): imported by both the backend playtest
 * writer (`game-projects.ts`) and Studio packagers (`taptapStoreArt.ts`) so the
 * writer and parser cannot drift.
 */

export const PLAYTEST_SCREENSHOTS_DIR = 'assets/playtests';
export const PLAYTEST_CONTACT_SHEET_TAG = 'sheet';

const IMAGE_FILE_RE = /\.(?:png|jpe?g|webp)$/i;
const CONTACT_SHEET_RE = /(?:^|[-_/])sheet(?:[-_.]|$)/i;
const EXPLICIT_SCREENSHOT_RE = /^(?:assets\/)?screenshots\/.*\.(?:png|jpe?g|webp)$/i;
const PLAYTEST_FILE_RE = /^assets\/playtests\/([^/]+)\.(?:png|jpe?g|webp)$/i;
const FULL_UUID_END_RE = /^(.+)-(\d+)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const DEFAULT_ROOM_PREFIX_RE = /^(test-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(\d+)-(.+)$/i;
const GENERIC_ROOM_PREFIX_RE = /^(.+?)-(\d+)-(.+)$/;
const SHORT_TOKEN_SUFFIX_RE = /^(.+)-([0-9a-f]{8})$/i;
const BURST_LABEL_RE = /^(.+)_(\d+)$/;

function shortToken(token: string): string {
  return token.slice(0, 8);
}

/** Label suffix used for individual burst frames (`<baseLabel>_<frameNumber>`). */
export function formatPlaytestBurstLabel(baseLabel: string, frameNumber: number): string {
  return `${baseLabel}_${frameNumber}`;
}

/** Filename for a scripted `screenshot` action (`<room>-<clientNumber>-<label>-<8-hex>.png`). */
export function formatPlaytestLabeledFilename(input: {
  room: string;
  clientNumber: number;
  label: string;
  token: string;
}): string {
  return `${input.room}-${input.clientNumber}-${input.label}-${shortToken(input.token)}.png`;
}

/** Filename for a scripted `burst` frame (`<room>-<clientNumber>-<baseLabel>_<frameNumber>-<8-hex>.png`). */
export function formatPlaytestBurstFilename(input: {
  room: string;
  clientNumber: number;
  baseLabel: string;
  frameNumber: number;
  token: string;
}): string {
  return formatPlaytestLabeledFilename({
    room: input.room,
    clientNumber: input.clientNumber,
    label: formatPlaytestBurstLabel(input.baseLabel, input.frameNumber),
    token: input.token,
  });
}

/** Filename for the end-of-run playtest screenshot (`<room>-<clientNumber>-<uuid>.png`). */
export function formatPlaytestEndFilename(input: {
  room: string;
  clientNumber: number;
  uuid: string;
}): string {
  return `${input.room}-${input.clientNumber}-${input.uuid}.png`;
}

/** Filename for a multi-frame playtest contact sheet (`<room>-<clientNumber>-sheet-<8-hex>.<ext>`). */
export function formatPlaytestContactSheetFilename(input: {
  room: string;
  clientNumber: number;
  token: string;
  extension?: 'png' | 'jpg' | 'webp';
}): string {
  const ext = input.extension ?? 'png';
  return `${input.room}-${input.clientNumber}-${PLAYTEST_CONTACT_SHEET_TAG}-${shortToken(input.token)}.${ext}`;
}

/** Game-relative path for a playtest screenshot file served under `/play/assets/playtests/`. */
export function playtestAssetRelativePath(filename: string): string {
  return `${PLAYTEST_SCREENSHOTS_DIR}/${filename}`;
}

export type GameScreenshotClassification =
  | { kind: 'ignore' }
  | { kind: 'explicit'; path: string }
  | { kind: 'playtest-labeled'; path: string; room: string; clientNumber: number; label: string }
  | { kind: 'playtest-burst'; path: string; room: string; clientNumber: number; baseLabel: string; frameNumber: number }
  | { kind: 'playtest-end'; path: string; room?: string; clientNumber?: number };

/** Classifies a game-relative file path against the playtest and explicit screenshot grammar. */
export function classifyGameScreenshotPath(rawPath: string): GameScreenshotClassification {
  const clean = rawPath.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
  if (!IMAGE_FILE_RE.test(clean) || CONTACT_SHEET_RE.test(clean)) {
    return { kind: 'ignore' };
  }
  if (EXPLICIT_SCREENSHOT_RE.test(clean)) {
    return { kind: 'explicit', path: clean };
  }
  const playtestMatch = PLAYTEST_FILE_RE.exec(clean);
  if (!playtestMatch) {
    return { kind: 'ignore' };
  }
  const stem = playtestMatch[1] ?? '';

  const endMatch = FULL_UUID_END_RE.exec(stem);
  if (endMatch) {
    return {
      kind: 'playtest-end',
      path: clean,
      room: endMatch[1],
      clientNumber: Number(endMatch[2]),
    };
  }

  const prefixMatch = DEFAULT_ROOM_PREFIX_RE.exec(stem) ?? GENERIC_ROOM_PREFIX_RE.exec(stem);
  if (prefixMatch) {
    const room = prefixMatch[1]!;
    const clientNumber = Number(prefixMatch[2]);
    const rest = prefixMatch[3]!;
    const tokenMatch = SHORT_TOKEN_SUFFIX_RE.exec(rest);
    if (tokenMatch) {
      const label = tokenMatch[1]!;
      if (label.toLowerCase() === PLAYTEST_CONTACT_SHEET_TAG) {
        return { kind: 'ignore' };
      }
      const burstMatch = BURST_LABEL_RE.exec(label);
      if (burstMatch) {
        return {
          kind: 'playtest-burst',
          path: clean,
          room,
          clientNumber,
          baseLabel: burstMatch[1]!,
          frameNumber: Number(burstMatch[2]),
        };
      }
      return {
        kind: 'playtest-labeled',
        path: clean,
        room,
        clientNumber,
        label,
      };
    }
  }

  return { kind: 'playtest-end', path: clean };
}

/**
 * Prioritizes game screenshot paths for store packaging:
 * 1. explicit `screenshots/` or `assets/screenshots/` files,
 * 2. labeled playtest frames grouped by room (preferring rooms with >= `preferredRoomSize` frames),
 * 3. end-of-playtest frames,
 * 4. rapid burst frames (contact sheets and unrelated assets are excluded).
 */
export function prioritizeGameScreenshotPaths(
  paths: readonly string[],
  preferredRoomSize = 3,
): string[] {
  const explicit: string[] = [];
  const labeledByRoom = new Map<string, string[]>();
  const endFrames: string[] = [];
  const burstFrames: string[] = [];

  for (const rawPath of paths) {
    const classified = classifyGameScreenshotPath(rawPath);
    switch (classified.kind) {
      case 'ignore':
        break;
      case 'explicit':
        explicit.push(classified.path);
        break;
      case 'playtest-labeled': {
        const group = labeledByRoom.get(classified.room) ?? [];
        group.push(classified.path);
        labeledByRoom.set(classified.room, group);
        break;
      }
      case 'playtest-end':
        endFrames.push(classified.path);
        break;
      case 'playtest-burst':
        burstFrames.push(classified.path);
        break;
    }
  }

  explicit.sort();
  const labeledRooms = [...labeledByRoom.values()]
    .map(group => [...group].sort())
    .sort(
      (a, b) => (b.length >= preferredRoomSize ? 1 : 0) - (a.length >= preferredRoomSize ? 1 : 0)
        || b.length - a.length,
    );
  endFrames.sort();
  burstFrames.sort();
  return [...explicit, ...labeledRooms.flat(), ...endFrames, ...burstFrames];
}
