import { disk } from "./disk.mjs";
import { kernel } from "./kernel.mjs";
import { updates } from "./updates.mjs";
import { native } from "./native.mjs";

export async function exercise(key, root, flow) {
  if (["desktop-absent","programs-absent","registration","exchange","expired-exchange"].includes(key)) return native(key, root);
  if (flow === "update") return updates(key, root);
  if (["quit","generate","login"].includes(flow) || key === "offline") return kernel(key, root);
  return disk(key, root);
}
