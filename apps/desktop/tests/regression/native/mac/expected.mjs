export const before = "bc1b0b5a47565790ae7e85a04c0277e97ca2d68f";
export const manual = {
  notification: ["notify", "User notification consent and a real notification center are required"],
  return: ["return", "Requires a delivered alert and a second editor"],
  denied: ["notification-center", "Requires user denial in System Settings"],
  badge: ["dock-taskbar", "No badge producer in this desktop build"],
  dragIn: ["drag", "Requires a Finder drag source and an editor drop target"],
  dragOut: ["drag", "No native file drag source in the local editor"],
  reveal: ["feedback", "Requires Finder selection after download notification"],
  cold: ["protocol", "Internal identity has no isolated LaunchServices handler"],
  warm: ["links", "Cannot route to a stock fixture by production scheme"],
  external: ["external", "External browsing disabled in isolated run"],
  startup: ["startup", "Login item requires installed identity and a fresh login session"],
  displays: ["bounds", "Requires a second independent display and disconnect"],
  wake: ["health", "Hosted runner cannot safely suspend its own session"],
  unlock: ["health", "Unlock requires an interactive user"],
  network: ["offline", "Switching interfaces would disconnect the hosted runner"],
  proxy: ["offline", "No isolated system proxy or second network service"],
  agent: ["agent", "No authorized Agent account on disposable runner"],
  permission: ["notification-center", "Consent must be decided by the user"],
};
export const probes = {
  install: "install",
  minimize: "chrome",
  maximize: "chrome",
  fullscreen: "bounds",
  restore: "bounds",
  single: "links",
  menu: "menu",
  shortcut: "menu",
  about: "help",
  language: "language",
  theme: "theme",
  jobs: "dock-taskbar",
  downloads: "dock-taskbar",
  tree: "accessibility",
  text: "context",
  link: "context",
  image: "context",
  copyText: "clipboard",
  copyImage: "clipboard",
  open: "folder",
  folder: "folder",
  diagnostics: "diagnostics",
  crash: "health",
  acceleration: "acceleration",
  close: "close",
  reopen: "close",
  quit: "quit",
};
for (const phase of ["before", "after"])
  for (let i = 1; i <= 3; i++) {
    probes[phase + i] = "mac-accessibility-crash";
    probes[phase + i + "save"] = "save";
  }
export function expected(platform) {
  return Object.entries({ ...probes, ...manual }).map(([name, value]) => ({
    id: "native." + name + "." + platform,
    suite: "journey",
    flow: "native",
    platform,
    features: [Array.isArray(value) ? value[0] : value],
  }));
}

export const assertions = {
  install: "Ad-hoc bundle verifies and produces a nonempty offline guest frame",
  minimize: "WindowServer loses the minimized window and restores exactly one",
  maximize: "WindowServer width increases and zoom can be reversed",
  fullscreen: "WindowServer fills the display at native fullscreen and restores original width",
  restore: "Persisted normal bounds match WindowServer after fullscreen exit",
  single: "A second launch exits cleanly and refocuses the original editor with draft intact",
  menu: "AX exposes Close Window",
  shortcut: "Command-plus increases zoom and Command-zero resets it",
  about: "About menu adds a native window and closing it returns to the editor",
  language: "File menu matches the system language",
  theme: "Window background tracks both system appearances without restarting",
  jobs: "Dock job progress changes twice then clears",
  downloads: "Dock download progress changes twice then clears",
  tree: "AX exposes web area and editable text",
  text: "Native edit menu exposes Select All",
  link: "Native link menu exposes Copy Link",
  image: "Native image menu exposes Copy Image",
  copyText: "System pasteboard preserves selected text",
  copyImage: "AppKit reads a 260 by 120 image from the pasteboard",
  open: "A real directory picker opens",
  folder: "Persisted folder matches the selected directory",
  diagnostics: "The saved ZIP contains readable diagnostics without a profile path",
  crash: "Renderer recovery returns to an editable document",
  acceleration: "An off preference disables hardware compositing at launch",
  close: "The app stays resident without a window after closing its last editor",
  reopen: "Pressing the Dock tile restores a visible window",
  quit: "Explicit quit returns exit code zero",
};
for (const key of Object.keys(probes).filter((k) => /^(before|after)/.test(k))) {
  assertions[key] = key.endsWith("save")
    ? "Save sheet writes the exact image and retains the draft"
    : "Expected footer style, accessible image menu and intact draft after right-click";
}
