# Closed-client recovery rehearsal

This directory is a test consumer, with no package manifest or shipped entry point. Run from the repository root with Node 26.13.1, pnpm 12.21.0 and the SQLite CLI on PATH. Fixtures use a temporary directory and disable the CLI startup file.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
node --test packages/desktop-migration/tests/*.ts
```

## Source map

Reviewed 0.27.4 at 10d1412092580a9d57a48a20ef1bd57c1094a634.

- apps/packaged/src/config.ts and paths.ts:50–124 resolve the default product root under %APPDATA%/Open Design or ~/Library/Application Support/Open Design. Append namespaces/{release-stable-win,release-stable,release-stable-intel}/data for Windows, Apple silicon or Intel respectively. The sibling user-data tree belongs to Electron and is off limits.
- The old launcher could relocate the namespace base or scope OD_DATA_DIR. The old daemon could use .od in development. No discovery of overrides, receipts or alternate folders here. Non-default locations require a future native confirmation flow.
- apps/daemon/src/db.ts:83–118 opens app.sqlite in WAL mode and runs migrations. The synthetic fixture uses the initial projects DDL. Only id, name and an external flag reach the list. The reader checks the catalog shape and user_version 0. The version string must come independently from installation detection.
- apps/daemon/src/server.ts:1473 and projects.ts:73–139,1600 resolve managed files under projects/&lt;id&gt; or external metadata_json.baseDir. Never dereference the latter. Windows device names and trailing dots are rejected for portability.

## Host boundary

After the old process has exited, call the internal T2 legacy/offline.ts openLegacy027(canonicalProductRoot, namespace, version) off the main thread. A trusted host owns all inputs, temp isolation and exclusive access. The rehearsal supplies synthetic roots only. The synchronous checks cannot protect against a concurrent hostile directory swap. Do not expose paths, exceptions, catalog bytes or the returned object to web content. No IPC or package export is registered.

Use view.projects for display and view.exportProject(id) for a managed selection. Save bytes exclusively outside the old tree and retain sha256 separately. Call verifyOffline(rereadBytes, sha256) before reporting success. SHA-256 checks integrity given a trusted digest. It provides no authentication or encryption. Treat contents as private, inert data. Never execute or render bundled files.

od-project-v1 JSON contains version, project and files with relative paths, SHA-256 and base64. Only visible regular files are included. Dot entries, empty directories, chat, settings and the DB are excluded. Links and nonportable names fail closed. Limits are 64 MiB per catalog, 1000 projects, 4096 visited entries, 32 directory levels, 16 MiB per file and 32 MiB total payload. A nonempty WAL or rollback journal blocks inspection. Never checkpoint, repair or remove sidecars from this tool.

## Failure drill

The tests overwrite only a synthetic executable marker in a separate installation tree, then reopen the catalog, compare original tree hashes and reverify the saved archive. The real installer must block an existing 0.27.x installation. This drill does not exercise NSIS, DMG, signatures, cross-generation locks or rollback. Keep the host entry disconnected pending native review. Discard only the isolated test sandbox after rehearsal.
