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
