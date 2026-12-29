// The shared operation schema only consumes the ratio names. Keep the canvas
// implementation out of Game and check these names against the source in tests.
export const canvasPresets = ["16:9", "9:16", "1:1", "4:3", "3:4"].map((ratio) => ({ ratio }));
