import { EventEmitter } from 'node:events';
import { join } from 'node:path';
export const notices = [];
export const dialog = {
  showMessageBoxSync: (options) => {
    notices.push(options);
    return 1;
  },
  showMessageBox: async (...args) => {
    notices.push(args.at(-1));
    return { response: 0 };
  },
  showErrorBox: (...args) => notices.push(args),
};
export const app = Object.assign(new EventEmitter(), {
  getLocale: () => 'en',
  getPath: () => join(globalThis.profileRoot, 'profile'),
  getVersion: () => '1.0.0-beta.4',
  isPackaged: false,
});
const display = { workArea: { x: 0, y: 0, width: 1440, height: 900 } };
export const screen = Object.assign(new EventEmitter(), {
  getAllDisplays: () => [display],
  getPrimaryDisplay: () => display,
});
export const session = { fromPartition: (partition) => ({ partition }) };
export const powerMonitor = new EventEmitter();
export const Menu = {},
  BrowserWindow = {},
  net = {},
  shell = {},
  clipboard = {},
  Notification = {},
  utilityProcess = {},
  powerSaveBlocker = {},
  nativeTheme = {};
