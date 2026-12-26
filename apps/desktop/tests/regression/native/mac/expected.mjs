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
  install:"install", minimize:"chrome", maximize:"chrome", fullscreen:"bounds", restore:"bounds",
  single:"links", menu:"menu", shortcut:"menu", about:"help", language:"language", theme:"theme",
  jobs:"dock-taskbar", downloads:"dock-taskbar", tree:"accessibility", text:"context", link:"context",
  image:"context", copyText:"clipboard", copyImage:"clipboard", open:"folder", folder:"folder",
  diagnostics:"diagnostics", crash:"health", acceleration:"acceleration", close:"close", reopen:"close", quit:"quit",
};
for (const phase of ["before","after"]) for (let i=1;i<=3;i++) {
  probes[phase+i]="mac-accessibility-crash";
  probes[phase+i+"save"]="save";
}
export function expected(platform) {
  return Object.entries({...probes,...manual}).map(([name, value])=>({
    id:"native."+name+"."+platform,suite:"journey",flow:"native",platform,
    features:[Array.isArray(value)?value[0]:value],
  }));
}
