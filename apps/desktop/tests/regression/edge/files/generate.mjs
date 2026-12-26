import { join, win32, posix } from "node:path";
import { check, suggest, sandbox, collision, hash } from "./probes.mjs";
import { layout, agent } from "./storage.mjs";
import { deriveAccountKey } from "@open-design/desktop-adapters";
const pool = [
  "中文",
  "日本語",
  "한글",
  "عربي",
  "😀",
  "é",
  "é",
  " a  b ",
  '"',
  "'",
  "&%!^()[]$" + String.fromCharCode(96) + ";#",
  ".hidden",
  "end.",
  "CON",
  "NUL",
  "COM1",
  "PRN.txt",
  "LPT9",
  "x:*?<>|",
  "A",
  "a",
  "ODFILE~1",
  "\\\\host\\share",
  "Z:\\mapped",
  "../",
  "..",
  "\0",
  "\u202e",
  "x".repeat(255),
  "界".repeat(110),
  "😀".repeat(80),
];
export function stream(seed) {
  let state = seed >>> 0;
  return (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  };
}
export function sample(next) {
  return Array.from({ length: next(5) + 1 }, () => pool[next(pool.length)]).join("");
}
export function property(raw) {
  const name = suggest(raw);
  check(
    name && Buffer.byteLength(name) <= 240 && !/[\\/:*?"<>|\p{Cc}\p{Bidi_Control}]/u.test(name),
    "unsafe leaf",
  );
  check(!/[. ]$/.test(name), "trailing dot or space");
  check(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name), "device leaf");
  check(suggest(name) === name, "not idempotent");
  for (const p of [win32, posix]) check(p.basename(p.join("root", name)) === name, "leaf escaped");
  if (
    raw &&
    Buffer.byteLength(raw) <= 240 &&
    !/[\\/:*?"<>|\p{Cc}\p{Bidi_Control}]|[. ]$/u.test(raw) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(raw)
  )
    check(name === raw, "encoding changed");
  check(deriveAccountKey(raw) === hash(raw).slice(0, 24), "account key mismatch");
  check(win32.dirname(win32.join("Z:/", name)) === win32.normalize("Z:/"), "mapped path escaped");
}
export async function disk(raw, index) {
  // Never feed untrusted path components to the OS. Raw invalid names are tested above.
  const leaf =
    "f-" +
    Array.from(raw.replace(/[^\p{L}\p{N}\p{M}😀 ._&!#%()'-]/gu, "_"))
      .slice(0, 18)
      .join("") +
    "-z";
  if (index % 20 === 2) return sandbox((s) => agent(s, leaf));
  if (index % 2) return sandbox((s) => collision(s, leaf + ".txt", leaf.toUpperCase() + ".txt"));
  return sandbox((s) => layout(s, index % 10 === 0 ? join("long".repeat(30), "long".repeat(30), leaf) : leaf));
}
export async function minimize(text, fails) {
  let a = Array.from(text);
  for (let n = Math.max(1, Math.floor(a.length / 2)); n; n = Math.floor(n / 2)) {
    for (let i = 0; i + n <= a.length; ) {
      const b = a.slice(0, i).concat(a.slice(i + n));
      if (await fails(b.join(""))) a = b;
      else i++;
    }
  }
  return a.join("");
}
export async function probe(fn, raw) {
  try {
    await fn(raw);
  } catch (e) {
    const why = e.code ?? e.message;
    const input = await minimize(raw, async (s) => {
      try {
        await fn(s);
        return false;
      } catch (other) {
        return (other.code ?? other.message) === why;
      }
    });
    e.input = input;
    throw e;
  }
}
