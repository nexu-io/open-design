# Windows native regression

Run on an isolated GitHub-hosted Windows Server 2025 x64 runner with the English desktop, Node from .node-version and a fresh output directory. Use the CI native package builder with the NSIS compiler and unsigned beta.4 fixture. The runner consumes the same installer, Electron archive, observer and activation fixture as the Windows journey. The orchestrator supplies the revision of the product under test.

```sh
node apps/desktop/tests/regression/native/windows/run.mjs --out evidence --shard 1/1 --commit "$SHA"
```

For three independent VMs use 1/3, 2/3 and 3/3. Collect every expected.json, results.jsonl and adjacent PNG file. Do not run shards concurrently on the same host. Repeat runs need separate output directories. The common report gate decides acceptance including blocked rows. A native probe failure also sets a failing process status.

The installation must start on a clean profile. The Windows journey observer blocks outbound traffic for the installed path before launch. The tests operate on the actual offline recovery page, check Win32 state, UI Automation, clipboard, registry, shortcuts and files, and capture the client or a read-only system state inspector. The first shard temporarily corrupts two test shortcuts and verifies rejection before restoring their bytes. No signed setup, real identity or generation service is used.

Chromium scale factors are simulated. Only a real Windows display change counts as system DPI. The standalone feedback driver loads the installed product modules with synthetic samples in a separate Electron runtime. It measures only the Explorer button crop or the test filename in a banner. The activation fixture invokes the original registration routine separately because unsigned NSIS intentionally skips it. These supplemental checks never count as native packaged passes. The generated manual.md covers Windows 10/11 checks that need a physical device, signed registration or an isolated Studio environment. A Server 2025 notification policy, taskbar, virtual GPU and display topology do not establish client Windows parity.

## Repeatability

Groups in groups.mjs stay together on a shard. Group boundaries close the previous application. The individual PowerShell probes time out after 50 seconds and the standalone Electron probes after 55 seconds. On failure the driver captures the client, dismisses only its own dialogs and closes only the installed test process. Run two rounds on separate clean VMs. Compare each group's scenario IDs, statuses and evidence levels. Identical failures are reproducible failures. Keep both rounds, number attempts per ID from one, and retain any earlier failures for the aggregate gate.
