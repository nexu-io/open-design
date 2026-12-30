---
name: desktop-client
description: Change the Open Design desktop client (apps/desktop, packages/bridge-contract, packages/desktop-core, packages/desktop-adapters, packaging, contracts) without breaking its architecture. Use before adding a feature, fixing a bug or reviewing a change there, especially around quit, close, account switching, updates and downloads.
---

# Change the desktop client

`AGENTS.md` holds the rules and `scripts/guard.ts` enforces them. This skill helps you apply them. If they disagree with this file, they win.

Studio pages live in `products/cloud/` and follow that directory's own `AGENTS.md`. The client never imports from `products/**`.

## 1. Pick the layer first

Put each piece in the lowest layer that can hold it.

| The change is | It goes in |
| --- | --- |
| A type, schema, error code or capability definition shared with the page | `packages/bridge-contract` |
| A decision: "given this state, may we quit, switch or update?" | `packages/desktop-core`, as a pure function or in one of the five reducers |
| Disk, SQLite, keychain, network, child process | `packages/desktop-adapters`, in the matching band |
| Electron windows, menus, dialogs, wiring | `apps/desktop/src` |
| Installers, signing, publishing | `packaging` |
| Data shared with `main` | `contracts` (JSON only, no code) |

A feature often needs two or three of these. Write the decision in core with a unit test, then let the shell call it. For example, `unchangedEditor` and `windowCloseAction` are decided in core and used by `close.ts`.

## 2. Boundaries you may not bypass

- Imports go down only: shell, adapters, core, contract. Core has no Electron and no I/O.
- Reducers do not import each other. Cross-slice behavior goes in `reducer/coordinate-kernel.ts`.
- Adapter bands: `os-security` and `redaction`, then `storage`, then `transfer`, `updater`, `legacy` and `telemetry`. Bands on the same level do not import each other.
- `ipcMain` only in `ipc-transport.ts`. A new page-facing call is a capability, not a new channel. Register it from the feature with `transport.register()`, as `main.ts` and `job-reports.ts` do.
- `node:sqlite` only in `storage/`. `safeStorage` only in `os-security/`, async APIs only.
- Only `authorize.ts` creates an authorized call.
- Read environment variables one key at a time. Use the network adapter instead of a bare `fetch`.
- Remove staged files through the stage that owns them.
- `*.real.test.ts` uses the real disk and SQLite. Never mock them there.
- `main.ts` stays under 80 lines.

If the guard fails, move the code. Do not edit the guard, its allowlists or a CODEOWNERS anchor to make a feature pass.

## 3. Quit, close, account switching and updates

`close.ts`, `quit.ts`, `account-windows.ts` and `update-restart.ts` depend on each other. Read all four before editing one.

- **The kernel owns the state.** Read `runtime.getState()` and change it with `runtime.dispatch()`. Do not add another "is quitting" or "is switching" boolean to the shell.
- **Every path that leaves the editor asks first.** Use `lockForLeave`, `confirmLeave`, `navigateEditor` or `guardClose`. Do not call `win.destroy()`, `loadURL()` or `reload()` on an editor directly.
- **Check again after every `await`.** The window may be destroyed, a quit may have started or the account may have changed. Check `win.isDestroyed()`, `quit.phase` and the session.
- **Consent expires.** If the page changed or a download started after the user agreed, cancel. See `snapshot.valid()` and `downloads.admissions`.
- **Unlock on every exit.** A cancelled or failed flow must release the editor lock and resume sign-in.
- **System shutdown has about 3 seconds in total.** Do not add a dialog or an unbounded wait to that path.
- **Studio does not yet tell the client whether a draft is saved.** The client infers it from the page in `unsent-preload.cts`. Treat "unknown" as "unsaved".

## 4. Checks before you open a PR

```bash
pnpm typecheck
pnpm test
pnpm guard --json
pnpm dev:demo
pnpm lint            # already reports findings on next; add none
```

If you touched `packaging`, also run `node --test packaging/rehearsal/*.test.mjs packaging/release/*.test.mjs`. If you touched `contracts`, run `pnpm run check:legacy-parity`.

`pnpm test` mostly uses a simulated Electron. For window behavior, also run the matching real-Electron scripts in `apps/desktop/tests`:

| You changed | Scripts (`*-smoke.mjs`) |
| --- | --- |
| Quit or close | `quit`, `quit-flush`, `close`, `leave`, `agent-quit` |
| Draft detection | `unsent`, `leave` |
| Accounts or sign-in | `account-switch`, `browser-login`, `studio-expiry` |
| Updates | `update`, `startup-update` |
| Downloads | `download-resume`, `download-feedback`, `storage` |
| Windows | `project-windows`, `window-state`, `window-theme` |

From `apps/desktop`, after `pnpm typecheck` (run `pnpm exec install-electron` once if the binary is missing). On Linux:

```bash
dir=$(mktemp -d)
OD_SMOKE_ROOT=$dir xvfb-run -a pnpm exec electron --no-sandbox --user-data-dir="$dir" \
  tests/quit-smoke.mjs windows
```

On macOS and Windows, drop `xvfb-run -a` and `--no-sandbox`. Use a new directory for each scenario. Scripts that check a restart (`--restart`, `restart` and `-resume` modes) need the same directory for all launches of that scenario. The last argument is the mode; read the top of the script and its `mode ===` checks for the values. `agent-quit` also needs a disposable `HOME` with a matching `CLAUDE_CONFIG_DIR`, `window-state` needs a window manager, and `storage` must not run as root. `login-smoke.mjs` and `download-smoke.mjs` are helpers that `electron-smoke.mjs` runs, so do not launch them alone.

In the PR, list which scripts and modes you ran and on which system. Say which you did not run.

## 5. Common mistakes

- Putting a rule in the shell because the window code was already open. It then has no pure test.
- Fixing a quit bug with a new flag instead of finding which state the kernel is missing.
- Testing only the success path. Also test cancel, timeout, a destroyed window and a second request while the first is running.
- Adding a table, setting or report that nothing in the real startup path uses. Ship it with its caller.
- Splitting a file only to reduce its line count. Split when a decision can move down a layer.
- Copying code from the web app into the client. Agree on a contract instead.
