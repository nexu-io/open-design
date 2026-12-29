import cloudCopy from "./i18n/cloud.json" with { type: "json" };
import type { BrowserWindow, MenuItemConstructorOptions as Item } from "electron";
import type { CloudSelection, Environment } from "./cloud.js";
import { requestRestart } from "./quit.js";

export function cloudMenu(win: BrowserWindow, zh: boolean, selection: CloudSelection): Item[] {
  const { current, save } = selection;
  if (!save) return [];
  const text = zh ? cloudCopy.zh : cloudCopy.en;
  const labels = text.names;
  const submenu: Item[] = (Object.keys(labels) as Environment[]).map(id => ({
    id: "cloud-" + id, label: labels[id], enabled: id !== current,
    click: () => requestRestart(win, () => save(id)),
  }));
  if (current !== "production") submenu.push({ type: "separator" }, {
    enabled: false, label: text.restricted,
  });
  if (current === "local") submenu.push({ enabled: false, label: text.signInDisabled });
  return [{ label: text.menu + " · " + labels[current], submenu }];
}
