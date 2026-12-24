import assert from "node:assert/strict";
import { homedir } from "node:os";
import { it } from "node:test";
import { loginItem } from "../dist/login-item.js";

const bundle = "/Applications/OpenDesign.app/Contents/MacOS/OpenDesign";
const local = "C:/Users/test/AppData/Local";
const installed = local + "/Programs/OpenDesign Next Test/OpenDesign Next Test.exe";
function fixture() {
  const writes: boolean[] = [];
  const state = { status: "not-registered", openAtLogin: false, executableWillLaunchAtLogin: false };
  const host = {
    isPackaged: true, isInApplicationsFolder: () => true,
    getLoginItemSettings: () => state,
    setLoginItemSettings: ({ openAtLogin }) => { writes.push(openAtLogin); },
  };
  return { host, state, writes };
}

it("requires an installed copy before registration but permits removal", () => {
  const { host, writes } = fixture();
  host.isInApplicationsFolder = () => false;
  const mac = loginItem(host, "darwin", bundle, undefined);
  assert.equal(mac.set(true), "install");
  assert.equal(loginItem(host, "win32", "C:/Temp/OpenDesign Next Test.exe", local).set(true), "install");
  host.isInApplicationsFolder = () => true;
  assert.equal(loginItem(host, "darwin", "/Downloads" + bundle, undefined).set(true), "install");
  assert.equal(loginItem(host, "win32", installed, undefined).set(true), "install");
  assert.equal(loginItem(host, "linux", "", undefined).read(), undefined);
  host.isPackaged = false;
  assert.equal(loginItem(host, "win32", installed, local).set(true), "install");
  assert.deepEqual(writes, []);
  assert.equal(mac.set(false), undefined);
  assert.deepEqual(writes, [false]);
});

it("reflects macOS approval and external changes without caching intent", () => {
  const { host, state, writes } = fixture();
  const item = loginItem(host, "darwin", bundle, undefined);
  assert.equal(item.read()?.enabled, false);
  host.setLoginItemSettings = ({ openAtLogin }) => { writes.push(openAtLogin); state.status = "requires-approval"; };
  assert.equal(loginItem(host, "darwin", process.platform === "win32" ? bundle : homedir() + bundle, undefined).set(true), "approval");
  host.setLoginItemSettings = ({ openAtLogin }) => { writes.push(openAtLogin); };
  assert.equal(item.set(true), "approval");
  assert.equal(item.read()?.enabled, false);
  state.status = "enabled";
  assert.equal(item.read()?.enabled, true);
  assert.equal(loginItem(host, "darwin", bundle.replace("/OpenDesign.app", "/Tools/OpenDesign.app"), undefined).set(true), undefined);
  assert.equal(item.set(false), "denied");
  assert.deepEqual(writes, [true, true, false]);
});

it("checks Windows startup deactivation and handles OS errors", () => {
  const { host, state } = fixture();
  const item = loginItem(host, "win32", installed, local);
  state.openAtLogin = true;
  assert.equal(item.set(true), "denied");
  state.executableWillLaunchAtLogin = true;
  assert.equal(item.set(true), undefined);
  assert.equal(item.read()?.enabled, true);
  host.setLoginItemSettings = () => { throw Error(); };
  assert.equal(item.set(false), "denied");
  host.getLoginItemSettings = () => { throw Error(); };
  assert.equal(item.read(), undefined);
});
