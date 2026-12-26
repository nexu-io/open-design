import test from "node:test";
import assert from "node:assert/strict";
import { scan, rules } from "./checks.mjs";

export const positive = [
  ["navigation-turn","ts","function retry(e){ e.preventDefault(); if (view.isLoadingMainFrame()) return; load(); }"],
  ["navigation-turn","ts","e.preventDefault(); const skip = w.isLoading();"],
  ["install-proof","ts","const isInstalled = path => fs.existsSync(path)"],
  ["install-proof","ts","function installed(){ return existsSync(dir); }"],
  ["install-proof","ps1","function Test-Installed { return Test-Path -LiteralPath $root }"],
  ["silent-save","ts","try { await fs.writeFile(path, body) } catch {}"],
  ["silent-save","ts","store.saveDraft(row).catch(() => {})"],
  ["ansi-path","cs","[DllImport(\"kernel32.dll\")] static extern bool DeleteFileA(string path);"],
  ["ansi-path","nsi","System::Call 'kernel32::MoveFileExA(t,t,i)'"],
];
export const negative = [
  ["ts","e.preventDefault(); setImmediate(() => { if (w.isLoading()) return; });"],
  ["ts","e.preventDefault(); await turn(); if(w.isLoadingMainFrame()) return;"],
  ["ts","function retry(){ if(w.isLoading()) return; e.preventDefault(); }"],
  ["ts","function isInstalled(){ return existsSync(dir) && verifyReceipt(dir); }"],
  ["ts","const exists = existsSync(dir)"],
  ["ts","function installed(){ return verifyTree(root); }"],
  ["ps1","function Test-Installation { Test-Path $root; Confirm-Tree $root }"],
  ["ts","try { saveDraft(d) } catch { warn(); }"],
  ["ts","writeFile(path, bytes).catch(() => notify())"],
  ["ts","removeTemp(path).catch(() => {})"],
  ["ts","try { readFileSync(path) } catch {}"],
  ["cs","static extern bool DeleteFileW(string path);"],
  ["cs","// MoveFileExA was replaced by MoveFileExW"],
  ["nsi","System::Call 'kernel32::CreateFileW(t)'"],
];
test("narrow rules catch the bad fixture and spare the paired control", () => {
  const samples = positive.map(([,ext,text],i) => [i + "." + ext, text]);
  assert.deepEqual(scan(samples).map(hit => hit.rule), positive.map(([rule]) => rule));
  assert.deepEqual(scan(negative.map(([ext,text],i) => [i + "." + ext, text])), []);
  assert.equal(new Set(positive.map(([id]) => id)).size, Object.keys(rules).length);
});
test("no regression in desktop or install sources", () => assert.deepEqual(scan(), []));
