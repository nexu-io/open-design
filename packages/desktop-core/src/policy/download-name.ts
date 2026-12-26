export const WINDOWS_RESERVED_DEVICE_RE: RegExp =
  /^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(\.|$)/i;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Leave space for the copy number on both UTF-8 and UTF-16 volumes.
export function downloadName(raw: string): string {
  let name = raw.replace(/[\\/:*?"<>|\p{Bidi_Control}\p{Cc}]/gu, "_");
  if (name.length > 240 || Buffer.byteLength(name) > 240) {
    const suffix = /\.[a-z0-9]{1,12}$/i.exec(name)?.[0] ?? "";
    let bytes = suffix.length, stem = "";
    for (const { segment } of graphemes.segment(name.slice(0, name.length - suffix.length))) {
      bytes += Buffer.byteLength(segment);
      if (bytes > 240 || stem.length + segment.length + suffix.length > 240) break;
      stem += segment;
    }
    name = (stem || "download") + suffix;
  }
  name = name.replace(/[. ]+$/, "");
  return !name || WINDOWS_RESERVED_DEVICE_RE.test(name) ? "download" : name;
}
