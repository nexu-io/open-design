// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { describe, expect, it, vi } from "vitest";
import { SourceEditor } from "./SourceEditor";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("source editor acknowledgements during IME input", () => {
  it.each([["confirm", "saved中", "saved中"], ["cancel", "saved", "saved!"]])(
    "preserves an active candidate and reconciles the delayed receipt on %s",
    async (_action, finalText, expected) => {
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      let pending = false;
      const change = vi.fn(() => { pending = true; });
      const render = (content: string) => root.render(<SourceEditor filePath="intro.html"
        content={content} submitted="saved" onChange={change} hasPendingChange={() => pending} />);
      try {
        await act(async () => render("before"));
        const view = EditorView.findFromDOM(host.querySelector(".cm-editor")!)!;
        view.focus();
        const replace = (text: string) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
        replace("saved");
        view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        replace("savedzhong");
        pending = false;
        // The previous write was normalized and acknowledged while the next candidate was open.
        await act(async () => render("saved!"));
        expect(view.state.doc.toString()).toBe("savedzhong");
        expect(change.mock.calls).toEqual([["saved"]]);
        await act(async () => {
          replace(finalText);
          view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        });
        expect(view.state.doc.toString()).toBe(expected);
        expect(change.mock.calls).toEqual(finalText === "saved" ? [["saved"]] : [["saved"], [finalText]]);
      } finally {
        await act(async () => root.unmount());
        host.remove();
      }
    },
  );

  it("reconfigures readOnly in place without remounting or losing selection and undo history", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const render = (readOnly: boolean) =>
      root.render(<SourceEditor filePath="intro.html" content="hello" readOnly={readOnly} />);
    try {
      await act(async () => render(false));
      const initialView = EditorView.findFromDOM(host.querySelector(".cm-editor")!)!;
      initialView.dispatch({
        changes: { from: initialView.state.doc.length, insert: " world" },
        selection: { anchor: 6, head: 11 },
      });
      await act(async () => render(true));
      expect(EditorView.findFromDOM(host.querySelector(".cm-editor")!)).toBe(initialView);
      expect(initialView.state.readOnly).toBe(true);
      await act(async () => render(false));
      expect(EditorView.findFromDOM(host.querySelector(".cm-editor")!)).toBe(initialView);
      expect(initialView.state.readOnly).toBe(false);
      expect(initialView.state.selection.main).toMatchObject({ from: 6, to: 11 });
      expect(undo(initialView)).toBe(true);
      expect(initialView.state.doc.toString()).toBe("hello");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
