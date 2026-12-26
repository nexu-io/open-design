import assert from "node:assert/strict";

// Compare the lower icon band only. A moving or bouncing tile is not progress.
export function checkProgress(idle, low, high, cleared, width, height) {
  assert([idle, low, high, cleared].every((frame) => frame.length === width * height * 4));
  function changes(a, b, start, end) {
    let changed = 0;
    for (let y = Math.floor(height * start); y < Math.floor(height * end); y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (Math.max(...[0, 1, 2].map((k) => Math.abs(a[i + k] - b[i + k]))) > 24) changed++;
      }
    return changed;
  }
  const area = width * height;
  assert(changes(idle, low, 0.5, 1) > area * 0.01, "No progress bar");
  assert(changes(low, high, 0.5, 1) > area * 0.004, "Progress never advanced");
  assert(changes(low, high, 0, 0.5) < area * 0.005, "Dock tile moved");
  assert(changes(idle, cleared, 0, 1) < area * 0.005, "Progress did not clear");
}

export function checkSave(actual, expected, text) {
  assert.equal(actual, expected);
  assert.equal(text, "Blue landscape");
}

// Only a stable, enabled Save panel in the isolated download directory may be pressed.
export function readyPanel(previous, current, directory) {
  return !!(
    previous?.enabled &&
    current?.enabled &&
    current.directory === directory &&
    current.filename !== "unknown" &&
    current.filename &&
    previous.directory === current.directory &&
    previous.filename === current.filename &&
    previous.kind === current.kind &&
    current.bounds.length === 4 &&
    previous.bounds.join() === current.bounds.join()
  );
}

// AppKit can hide the suffix in the edit field. The completion path is authoritative.
export function checkDestination(panel, folder, filename) {
  assert.equal(folder, panel.directory);
  assert(
    filename === panel.filename || (!panel.filename.endsWith(".svg") && filename === panel.filename + ".svg"),
  );
}

// Keep only the AX-identified synthetic fields and Save button, including on Retina.
export function panelBitmap(bitmap, width, height, { bounds: [x, y, w, h], controls }) {
  assert(w > 0 && h > 0 && bitmap.length === width * height * 4);
  const out = Buffer.alloc(bitmap.length, 255);
  let copied = false;
  for (const [left, top, cw, ch] of controls) {
    if (!(cw > 0 && ch > 0 && cw <= 800 && ch <= 80)) continue;
    const start = Math.max(0, Math.ceil(((left - x) * width) / w));
    const end = Math.min(width, Math.floor(((left + cw - x) * width) / w));
    if (end <= start) continue;
    const bottom = Math.min(height, Math.floor(((top + ch - y) * height) / h));
    for (let row = Math.max(0, Math.ceil(((top - y) * height) / h)); row < bottom; row++) {
      const offset = (row * width + start) * 4;
      bitmap.copy(out, offset, offset, (row * width + end) * 4);
      copied = true;
    }
  }
  assert(copied);
  return out;
}
