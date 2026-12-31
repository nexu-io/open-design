# Publishing An OpenDesign Plugin

OpenDesign registry publishing is GitHub-backed in v1. The CLI remains the
canonical workflow; the product UI and agent flows wrap these commands.

## 1. Scaffold

```bash
od plugin scaffold --id figma-workflow --title "Figma workflow" --out ./plugins/community
```

The scaffold command creates `./plugins/community/figma-workflow/`. Plugin IDs
must be lowercase, start with a letter, and use only `[a-z0-9._-]`; slash-
separated registry paths are used by catalogs, not by `od plugin scaffold`.
The generated `open-design.json` is the OpenDesign sidecar next to `SKILL.md`.

## 2. Validate And Pack

```bash
od plugin validate ./plugins/community/figma-workflow --no-daemon
od plugin pack ./plugins/community/figma-workflow
```

`SKILL.md` and `open-design.json` are the source files used in this example.
`od plugin pack` writes a .tgz archive next to the plugin folder by default;
if you pass `--out`, give it the archive filename, not a directory.

## 3. Authenticate

```bash
od plugin login
od plugin whoami --json
```

These commands wrap GitHub CLI. Tokens stay in `gh`; OpenDesign does not store
GitHub credentials.

## 4. Publish

```bash
od plugin publish figma-workflow --to open-design --repo https://github.com/acme/figma-workflow
```

This command prints a GitHub submission link and suggested body. Open the
link to review and submit; running the command alone does not publish the
plugin. The generated body identifies the target registry entry path.

## 5. Install From The Registry

```bash
od marketplace refresh official
od marketplace search "figma-workflow" --json
od plugin install acme/figma-workflow
od plugin info acme/figma-workflow --json
```

Replace `acme/figma-workflow` with the full registry name returned by search.
Installs preserve marketplace provenance, resolved source, manifest digest, and
archive integrity. `official` and `trusted` sources install as trusted;
`restricted` sources stay restricted until the user grants more trust.

## 6. Yank A Version

```bash
od plugin yank acme/figma-workflow@1.0.0 --reason "Security issue"
```

Use the full registry name plus the exact version, not the short scaffold ID.
The command prints a registry review link; it does not yank a version by
itself. Yanking never deletes metadata or bytes. New installs refuse yanked versions;
existing exact lockfile replays can still warn and proceed if the archive
remains reachable and integrity matches.
