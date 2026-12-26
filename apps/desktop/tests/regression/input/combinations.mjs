import { BrowserWindow } from "electron";
import { trackEdits, hasUnsent } from "../../../dist/unsent.js";

// Short sequences allow exhaustive minimization by number of retained edits.
// Replay from a clean DOM, preserving order. A clean field can be a real edit
// followed by deletion, so it cannot stand in for an untouched field.
function* subsets(actions, size, start = 0) {
  if (!size) { yield []; return; }
  for (let i = start; i <= actions.length - size; i++)
    for (const rest of subsets(actions, size - 1, i + 1)) yield [actions[i], ...rest];
}

export async function sequence({ edits }) {
  const win = new BrowserWindow({ show: false, width: 800, height: 600 });
  const view = win.webContents;
  trackEdits(view);
  try {
    await win.loadURL("data:text/html,<main></main>");
    const run = code => view.executeJavaScript(code);
    async function replay(actions) {
      await run(`document.body.innerHTML='<textarea></textarea><div contenteditable style="width:200px"></div><aside></aside>';
        window.boxes=[document.querySelector("textarea"),document.querySelector("div"),
        document.querySelector("aside").attachShadow({mode:"open"}).appendChild(document.createElement("textarea"))];true`);
      const values = { text: "文", space: " ", rtl: "שלום", emoji: "🌊", clear: "" };
      const model = ["", "", ""];
      for (const action of actions) {
        const [index, value] = action.split("-");
        const next = values[value];
        await run('window.box=boxes[' + index + '];box.focus();document.execCommand("selectAll")');
        if (next) await view.insertText(next);
        else await run('document.execCommand("delete")');
        model[index] = next;
      }
      const actual = await run("boxes.map(b=>(b.value ?? b.innerText).trim())");
      if (actual.some((s, i) => s !== model[i].trim())) throw Error("fixture");
      const dirty = actual.some(Boolean);
      if (await hasUnsent(view) !== dirty) return dirty ? "missed draft" : "false prompt";
    }
    const actions = edits.split(",");
    const reason = await replay(actions);
    if (!reason) return;
    for (let n = 1; n <= actions.length; n++)
      for (const shorter of subsets(actions, n))
        if (await replay(shorter) === reason) return reason + " minimal=" + shorter.join(",");
    return reason + " (not stable on reduction)";
  } finally { win.destroy(); }
}
