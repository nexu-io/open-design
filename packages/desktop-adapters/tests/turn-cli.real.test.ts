import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

for (const agent of ["claude", "agy"]) for (const crash of [false, true]) {
  it(agent + " closes the process group on " + (crash ? "crash" : "stop"),
    { skip: process.platform === "win32", timeout: 8000 }, async t => {
      const home = await mkdtemp(join(await realpath(tmpdir()), "od-cli-process-"));
      t.after(() => rm(home, { recursive: true, force: true }));
      const bin = join(home, ".local", "bin");
      await mkdir(bin, { recursive: true });
      const file = join(bin, agent);
      await writeFile(file, "#!/bin/sh\nsleep 20 &\necho $$ $!\n" + (crash ? "exit 7\n" : "wait\n"), { mode: 0o700 });
      // Isolate HOME in the test subprocess. Never search the developer's installation.
      const script = `
        import assert from "node:assert/strict";
        import { homedir } from "node:os";
        import { findAgent, runTurnCli } from "${import.meta.resolve("../dist/index.js")}";
        const [file, agent, mode] = process.argv.slice(1);
        const home = homedir();
        const program = await findAgent(agent, home);
        assert.equal(program?.file, file);
        const stop = new AbortController();
        await assert.rejects(runTurnCli(program, home, [], AbortSignal.any([stop.signal, AbortSignal.timeout(5000)]),
          () => {}, line => {
            console.log(line);
            if (mode === "stop") stop.abort();
            return false;
          }));
      `;
      const { stdout } = await promisify(execFile)(process.execPath,
        ["--input-type=module", "-e", script, file, agent, crash ? "crash" : "stop"], { env: { HOME: home } });
      const pids = stdout.trim().split(" ").map(Number);
      assert.equal(pids.length, 2);
      const alive = pid => {
        try { process.kill(pid, 0); return true; }
        catch (error) { assert.equal(error.code, "ESRCH"); return false; }
      };
      for (let n = 0; n < 50 && pids.some(alive); n++) await wait(20);
      assert.ok(!pids.some(alive));
    });
}
