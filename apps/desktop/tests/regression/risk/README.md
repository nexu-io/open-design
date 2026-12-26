# Desktop risk regression

Run `pnpm typecheck` first. Each one-based shard runs one Electron at a time.
Use three independent output directories, e.g. on Linux with Node 26, GTK 3
and OpenSSL available, with a display or Xvfb:

```sh
for i in 1 2 3; do
  xvfb-run -a node apps/desktop/tests/regression/risk/run.mjs --out "$TMPDIR/risk/$i" --shard "$i/3" --commit "$(git rev-parse HEAD)" &
done
wait
```

Use the report gate on all three `expected.json` files and their `results.jsonl`.
A repeated invocation appends attempts. Use fresh directories for new runs.
The 22-second deadline includes both processes in clean update cases.
On Linux the launcher checks for surviving members of each case's process
group. It requires DISPLAY for window captures and disables the OS sandbox
for these local fixtures only. Do not run against external content.

Login is the state at the start of the activity. Expiry uses an API 401 while
the editor stays open. Same-account refresh happens with the editors live.
Changed-account cases switch before opening the target projects. A second
switch returns to the original profile. Both transitions are valid.
Two-window cases put the only draft in the sibling. Three-window cases
put a distinct draft in every editor. A task occupies the last editor on
a report-authorized Studio route. The job starts before expiry or refresh.
Keeping a dirty document after reauthentication must retire its old channel
without resubmission. A clean document can establish a new channel.

The shell, Chromium, callback server, session partitions, project routing,
native downloads, update validation and quit coordination are real. Studio,
the system browser, generation responses, test policy, OS notification UI,
dialog choices, macOS update target and installer are local substitutes.
The parent relaunches Electron against the same profile after a successful
install decision. This does not test packaged updates or native OS prompts.

IDs use `risk.<login>.<windows>.<draft>.<activity>.<platform>`. The four
axis domains match the shared riskModel. All 144 combinations are feasible.

Each screenshot step points to a JPEG under `shots/<case id>/<attempt>/`.
Copy this directory with the JSONL. The images show the local Studio fixture
and synthetic drafts only. Each live window is captured separately. Quit
captures the final flush before destruction, then verifies zero windows.
Clean updates also capture the editor in the new process. Dialog choices
are simulated and logged separately. Missing, blank or unwritable captures
fail their steps and the case without short-circuiting other assertions.
