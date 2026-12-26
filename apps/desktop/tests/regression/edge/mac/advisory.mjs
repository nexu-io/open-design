import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUpdateStaging } from "@open-design/desktop-adapters";
import { sandbox } from "./sandbox.mjs";

// Deliberately impersonate an internal staging entry. Keep this separate from normal user journeys.
export async function advisory() {
  return sandbox([], async ({ data }) => {
    const dir = join(data, "od-update-Ab1235");
    mkdirSync(dir);
    const file = join(dir, "a".repeat(64) + ".zip");
    writeFileSync(file, "unrelated document");
    await cleanUpdateStaging(data);
    return { scenario: "unregistered exact internal layout", preserved: existsSync(file) };
  });
}
