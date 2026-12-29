import cloudCopy from "./i18n/cloud.json" with { type: "json" };
import type { BrowserWindow, MenuItemConstructorOptions as Item } from "electron";
import type { CloudSelection } from "./cloud.js";
import { requestRestart } from "./quit.js";

export function cloudMenu(win: BrowserWindow, zh: boolean, selection: CloudSelection): Item[] {
  const { current, save } = selection;
  if (!save) return [];
  const text = zh ? cloudCopy.zh : cloudCopy.en;
  const labels = text.names;
  const submenu: Item[] = (Object.keys(labels) as (keyof typeof labels)[]).map(id => {
    const item = { id: "cloud-" + id, label: labels[id] };
    if (id === "staging") return { ...item, enabled: false };
    return { ...item, enabled: id !== current, click: () => requestRestart(win, () => save(id)) };
  });
  if (current !== "production") submenu.push({ type: "separator" }, {
    enabled: false, label: text.restricted,
  });
  if (current === "local") submenu.push({ enabled: false, label: text.signInDisabled });
  return [{ label: text.menu + " · " + labels[current], submenu }];
}
