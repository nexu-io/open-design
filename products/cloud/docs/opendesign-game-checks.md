# Game 0.1.0-alpha.2 verification

## Platform alpha.5 verification

Game pins both the peer and development versions of contracts and shell-sdk to `0.1.0-alpha.5`. The manifest schema points at the same contracts release. The published dev-runtime `0.1.0-alpha.3` resolves the same contracts instance.

On the unpacked product built from `pilot/mfe` at `4b56b0db8` with these pins, both the npm CLI and [od-platform main at `f99ddfb6d`](https://github.com/nexu-io/od-platform/tree/f99ddfb6d1d3f93bb771987fc6e3bc6c172de37a) passed `check --tier L2` and `register --check`. Both validated the manifest, source boundary, styles, distribution budgets and registration conflicts. The fake host allowed loading without optional `models@1` and with degraded `session@1` and `billing@1`.

| Route | Passed | Warnings | Offline GET attempts over two mounts |
| --- | ---: | ---: | ---: |
| `/studios/game` | 18 | 1 | 14 |
| `/studios/game/explore` | 18 | 1 | 14 |
| `/studios/game/editor/catch-goose-3d` | 18 | 1 | 16 |
| `/studios/game/play/catch-goose-3d` | 18 | 1 | 16 |

Each isolated window kept one Lexical `textInput` capture listener after the first mount. The remount and timer checks passed. The worker recorded local diagnostics for `games/runtime-config`, `games/external-feed`, `settings/agents`, `agent-runtimes`, `super-agent/chats`, `super-agent/resources` and `games` under `/api/game/`. Edit and play also requested `games/catch-goose-3d/card`. No real network requests left the worker.

The static entry measured 40,274 gzip bytes and the distribution measured 1,441,678 gzip bytes. Three separate Chromium home probes each measured 965,250 gzip bytes through the first visible editor. This baseline predates #1137 and exceeds the 196,608-byte temporary cold budget. The CLI measures the static graph.

## Historical candidate on `pilot/mfe` at `85fdf4071`

Registration passed with both CLIs on the same extracted archive. The [build and measurement instructions](opendesign-game-product.md#pack-and-audit-the-platform-product) reproduce the checks. Node 26.11.1 packed 468 audited source files and a 3,319,842-byte tarball. The distribution budget covers `dist/` excluding source maps.

| Measurement | Gzip bytes | Limit | Result |
| --- | ---: | ---: | --- |
| Static entry graph | 38,982 | 102,400 | Pass |
| Cold Game mount | 963,815 | 196,608 | Over the temporary allowance |
| Entire distribution | 1,442,485 | 2,000,000 | Pass |

All three local Chromium runs measured the same cold total. The first visible composer still needs the workspace JavaScript (843,559 bytes), its CSS (80,989 bytes) and a runtime helper (285 bytes). The [separate composer split](opendesign-game-cold-start.md) is outside this candidate. The checker uses the registered 196,608-byte allowance on the static graph.

- The pinned dev-runtime 0.1.0-alpha.2 passed schema, source boundary, CSS and both static budgets. L2 exited 1. Home and explore reported listener and timer cleanup failures. Editor and play reported `Game host is not mounted` during teardown. The deep-link cancellation fix belongs to #1128.
- The CLI built from [od-platform `af2111c59`](https://github.com/nexu-io/od-platform/tree/af2111c596e267647fa8c148e7e166cb9c97cb50) passed L2 on all four routes with one first-mount Lexical warning per route. Its deterministic network responses do not exercise the same late fallback as the published worker. Both CLIs permitted loading with optional `models@1` missing and degraded `session@1` and `billing@1`.

## Historical candidate before the integration

The following measurements and raw reports apply to `4ccaef35c`, before the media, locale, isolated preview and style changes.

| Measurement | Gzip bytes | Limit | Result |
| --- | ---: | ---: | --- |
| Static entry graph | 138,911 | 196,608 | Within the temporary allowance |
| Cold Game mount | 8,480,264 | 196,608 | Over budget |
| Entire distribution | 12,895,134 | 2,000,000 | Over budget |

Three independent Chromium launches returned the same cold total. Each used the unpacked release, a fake platform bridge, shared peers and local HTTP gzip level 9. The probe counted Game response bodies requested through the first visible composer and two animation frames. It included the workspace dynamic import, its CSS and the community briefs. It excluded shell peers, HTTP headers, external services and backend data. This measures the product locally. Repeat on the signed composition before acceptance.

### Earlier unpacked CLI results

The published `@opendesignai/dev-runtime@0.1.0-alpha.2` accepts `od_origin=opengame` alongside `sourceProduct=opengame`. **Both commands still exit 1.** After merging #1136 from `pilot/mfe` at `9e0c98fc1`, the checker accepts both shared packages at `0.1.0-alpha.4`. Two stylesheets fail product scoping and the distribution exceeds its hard cap by 10,895,134 bytes. No source boundary or identity conflict was reported.

The run used Node 26.11.1 and [od-platform at `af2111c59`](https://github.com/nexu-io/od-platform/tree/af2111c596e267647fa8c148e7e166cb9c97cb50). Repeating both checks with the CLI built from that platform commit produced the same failures. From the extracted `package/` directory with the installed Game peers available in its parent, run the following commands using the Game installation's `od-app` binary.

~~~sh
od-app check --manifest open-design.json --tier L2
od-app register --manifest open-design.json --platform "$OD_PLATFORM" --check
~~~

The archive contains 495 files under `src/`, including the original Super Agent workspace. The package-level `sources.json` stays local. The distribution limit applies to `dist/` excluding source maps. The checker reads the 196,608-byte allowance from `product.json`. In separate copies we changed one field at a time to verify schema, route coverage and the 102,400-byte limit. The control results list only the additional diagnostics.

Neither command reached the mount worker or printed JSON to stdout. The report below preserves both exit codes and both output streams verbatim. The [combined run and independent route diagnostics](opendesign-game-cold-start.md) separate the package failures from lifecycle findings.

```json
{
  "package": "@opendesignai/game@0.1.0-alpha.2",
  "archiveBytes": 17440549,
  "sourceCount": 495,
  "integrity": "sha512-0E0TgDJeD6h+GTWcZpbgCtJUjBi4gHEr9EMK0w8hCsqJ5xLG6WiV9uQ8ExQ0UfD/A7YE8KbgO+rYTvzBJzPS/g==",
  "devRuntime": "0.1.0-alpha.2",
  "platform": "af2111c596e267647fa8c148e7e166cb9c97cb50",
  "contracts": "0.1.0-alpha.4",
  "shellSdk": "0.1.0-alpha.4",
  "check": {
    "status": 1,
    "stdout": "",
    "stderr": "od-app: CSS must be anchored to its own product root in ArtifactBrowserPane.css\nCSS must be anchored to its own product root in GameWorkspace.css\ndist budget: 12895134 gzip bytes exceeds 2000000\ngame: first load 138911, dist 12895134 gzip bytes\n"
  },
  "register": {
    "status": 1,
    "stdout": "",
    "stderr": "od-app: CSS must be anchored to its own product root in ArtifactBrowserPane.css\nCSS must be anchored to its own product root in GameWorkspace.css\ndist budget: 12895134 gzip bytes exceeds 2000000\ngame: first load 138911, dist 12895134 gzip bytes\n"
  },
  "diagnostics": {
    "smokeRoutes": [
      "/studios/game",
      "/studios/game/explore",
      "/studios/game/editor/catch-goose-3d",
      "/studios/game/play/catch-goose-3d"
    ],
    "negativeControls": [
      {
        "name": "invalid delivery",
        "status": 1,
        "extraDiagnostics": [
          "product schema: /delivery: must be equal to one of the allowed values",
          "artifact budget: 138911 gzip bytes exceeds 102400"
        ]
      },
      {
        "name": "foreign smoke route",
        "status": 1,
        "extraDiagnostics": [
          "routes must be unique literal paths inside the product base path",
          "artifact budget: 138911 gzip bytes exceeds 102400"
        ]
      },
      {
        "name": "missing navigation path",
        "status": 1,
        "extraDiagnostics": [
          "smoke.routes must cover every manifest navigation path"
        ]
      },
      {
        "name": "zero budget",
        "status": 1,
        "extraDiagnostics": [
          "product schema: /smoke/firstLoadBudget/gzip: must be >= 1",
          "artifact budget: 138911 gzip bytes exceeds 102400"
        ]
      },
      {
        "name": "standard budget",
        "status": 1,
        "extraDiagnostics": [
          "artifact budget: 138911 gzip bytes exceeds 102400"
        ]
      }
    ]
  },
  "coldGzipBytesByRun": [
    8480264,
    8480264,
    8480264
  ],
  "cold": {
    "chromium": "159.0.8154.6",
    "route": "/studios/game",
    "requests": [
      {
        "path": "/dist/App.js",
        "gzipBytes": 6587
      },
      {
        "path": "/dist/i18n-CYLhU5qy.js",
        "gzipBytes": 82942
      },
      {
        "path": "/dist/binding-DvMMK2c6.js",
        "gzipBytes": 289
      },
      {
        "path": "/dist/context-CSvE9oaP.js",
        "gzipBytes": 204
      },
      {
        "path": "/dist/signIn-DNGgqNqo.js",
        "gzipBytes": 1034
      },
      {
        "path": "/dist/account-plan-ToVdaRlm.js",
        "gzipBytes": 170
      },
      {
        "path": "/dist/briefs-UAc_p3eV.js",
        "gzipBytes": 3793
      },
      {
        "path": "/dist/routes-DxJWbtni.js",
        "gzipBytes": 1346
      },
      {
        "path": "/dist/App.css",
        "gzipBytes": 42546
      },
      {
        "path": "/dist/community-game-briefs.json",
        "gzipBytes": 20547
      },
      {
        "path": "/dist/GameWorkspace-y7Ndkpxu.js",
        "gzipBytes": 8154139
      },
      {
        "path": "/dist/GameWorkspace.css",
        "gzipBytes": 163852
      },
      {
        "path": "/dist/telegram.svg",
        "gzipBytes": 579
      },
      {
        "path": "/dist/google-ads.svg",
        "gzipBytes": 346
      },
      {
        "path": "/dist/meta.svg",
        "gzipBytes": 989
      },
      {
        "path": "/dist/douyin.svg",
        "gzipBytes": 901
      }
    ],
    "coldGzipBytes": 8480264
  }
}
```
