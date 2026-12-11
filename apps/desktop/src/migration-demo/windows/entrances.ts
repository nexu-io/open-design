// Deliberately different installer identities from both shipped products.
// Only the openmotion scheme is exercised under its real spelling, on a
// disposable Windows machine where there is no pre-existing registration.
export const identity = {
  old: { exe: "Open Design Migration PoC.exe", uninstall: "Uninstall Old PoC.exe", name: "Open Design Migration PoC", version: "0.1.0" },
  next: { exe: "OpenMotion Migration PoC.exe", uninstall: "Uninstall Next PoC.exe", name: "OpenMotion Migration PoC", version: "0.2.0" },
} as const;
export const registryKeys = {
  oldUninstall: "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OD-Inplace-Windows-PoC",
  nextUninstall: "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OM-Inplace-Windows-PoC",
  oldAppPath: "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + identity.old.exe,
  nextAppPath: "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + identity.next.exe,
  oldProtocol: "Software\\Classes\\od-inplace-poc",
  nextProtocol: "Software\\Classes\\openmotion",
} as const;

export type RegistryId = keyof typeof registryKeys;
export type ShortcutId = "startMenu" | "desktop";
export type EntryId = RegistryId | ShortcutId;
export const entryIds: readonly EntryId[] = [...Object.keys(registryKeys) as RegistryId[], "startMenu", "desktop"];
export const isShortcut = (id: EntryId): id is ShortcutId => id === "startMenu" || id === "desktop";
type Value = { name: string; kind: "String" | "DWord"; data: string | number };
export type Registry = { keys: { path: string; values: Value[] }[] };
export type Link = { target: string; arguments: string; workingDirectory: string; iconLocation: string; description: string; bytes?: string };
export type Entry = Registry | Link | null;
export type Entries = Record<EntryId, Entry>;

const str = (name: string, data: string): Value => ({ name, kind: "String", data });
const reg = (values: Value[]): Registry => ({ keys: [{ path: "", values }] });
const path = (slot: string, name: string) => slot + "\\" + name;
const protocol = (slot: string, exe: string, label: string): Registry => ({ keys: [
  { path: "", values: [str("", "URL:" + label), str("URL Protocol", "")] },
  { path: "DefaultIcon", values: [str("", path(slot, exe) + ",0")] },
  { path: "shell", values: [] },
  { path: "shell\\open", values: [] },
  { path: "shell\\open\\command", values: [str("", '"' + path(slot, exe) + '" "%1"')] },
] });
const uninstall = (slot: string, app: typeof identity.old | typeof identity.next): Registry => reg([
  str("DisplayName", app.name), str("DisplayVersion", app.version), str("InstallLocation", slot),
  str("DisplayIcon", path(slot, app.exe) + ",0"), str("UninstallString", '"' + path(slot, app.uninstall) + '"'),
  // Fixture uninstaller refuses removal. The independent helper owns restore.
  { name: "NoRemove", kind: "DWord", data: 1 },
]);
const shortcut = (slot: string, exe: string): Link => ({
  target: path(slot, exe), arguments: "", workingDirectory: slot, iconLocation: path(slot, exe) + ",0",
  description: "Isolated Windows in-place migration PoC",
});

export function plannedEntries(slot: string, version: keyof typeof identity, startMenu: boolean, desktop: boolean): Entries {
  const app = identity[version];
  const next = version === "next";
  return {
    oldUninstall: next ? null : uninstall(slot, app),
    nextUninstall: next ? uninstall(slot, app) : null,
    oldAppPath: reg([str("", path(slot, app.exe)), str("Path", slot)]),
    nextAppPath: next ? reg([str("", path(slot, app.exe)), str("Path", slot)]) : null,
    oldProtocol: protocol(slot, app.exe, "OD In-place PoC"),
    nextProtocol: next ? protocol(slot, app.exe, "OpenMotion") : null,
    startMenu: startMenu ? shortcut(slot, app.exe) : null,
    desktop: desktop ? shortcut(slot, app.exe) : null,
  };
}

function sorted(registry: Registry): Registry {
  return { keys: registry.keys.map(k => ({ path: k.path.toLowerCase(), values: k.values
    .map(v => ({ name: v.name.toLowerCase(), kind: v.kind, data: v.data })).sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.path.localeCompare(b.path)) };
}

export function sameEntry(actual: Entry, expected: Entry): boolean {
  if (actual === null || expected === null) return actual === expected;
  if ("keys" in actual && "keys" in expected) return JSON.stringify(sorted(actual)) === JSON.stringify(sorted(expected));
  if ("keys" in actual || "keys" in expected) return false;
  // Preserve exact original shortcut bytes on recovery, but verify newly
  // created links by their effective target / args / cwd / icon / description.
  if (expected.bytes !== undefined && actual.bytes !== expected.bytes) return false;
  const { bytes: _a, ...a } = actual;
  const { bytes: _b, ...b } = expected;
  return a.target.toLowerCase() === b.target.toLowerCase() && a.arguments === b.arguments &&
    a.workingDirectory.toLowerCase() === b.workingDirectory.toLowerCase() &&
    a.iconLocation.toLowerCase().replace(/,\s*/g, ",") === b.iconLocation.toLowerCase().replace(/,\s*/g, ",") &&
    a.description === b.description;
}

// Registry writes are multi-value, not atomic. A failed write may leave an
// empty key or a subset of either snapshot. Refuse to erase unknown entries.
export function recoverableEntry(actual: Entry, before: Entry, after: Entry): boolean {
  if (sameEntry(actual, before) || sameEntry(actual, after) || actual === null) return true;
  if (!("keys" in actual)) return false;
  const allowed = [before, after].flatMap(x => x && "keys" in x ? sorted(x).keys : []);
  return sorted(actual).keys.every(k => allowed.some(x => x.path === k.path) &&
    k.values.every(v => allowed.some(x => x.path === k.path && x.values.some(a => JSON.stringify(a) === JSON.stringify(v)))));
}
