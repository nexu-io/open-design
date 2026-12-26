# Desktop environment regression

Build the candidate with the repository Node and pnpm versions. Run once per OS and architecture. Use a fresh output directory per shard. When two machines have the same process architecture, set OD_ENV_VARIANT to a stable image label to disambiguate IDs.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
node apps/desktop/tests/regression/env/run.mjs --out "$OUT" --commit "$CANDIDATE" --shard 1/1 --seed 20261226 --cases 24
```

Pass the full SHA of the product under test. The runner writes expected.json before executing the shard, appends results.jsonl after each case, and exits nonzero for failures. Collect the files even on a red run. Only aggregate matching candidate runs. The count controls additional seeded login combinations. Zero still runs the fixed regressions. The shard selector is one-based. Use the same seed and count across shards.

To prepare expected.json independently before allocating a runner, add `--plan-platform darwin-arm64` (or darwin-x64, win32-x64, linux-x64) with the same OD_ENV_VARIANT as the actual job. This produces no execution results. Feed that list to the aggregator even if the job is cancelled.

## Risks in investigation order

|Risk|Reproduction and oracle|Limits|
|---|---|---|
|Managed Windows desktop cannot install|Run setup-files.ps1 under effective AllSigned, Restricted and constrained language, then simulate an absent PowerShell executable. Require a usable installation or relevant guidance in the installer.|Only the child process is restricted. No policy changes. The staged entry point uses a tiny unsigned payload, isolated HKCU key and known folders. No production installation.|
|Installation source busy, path too long or redirected|A parent process holds an exclusive file handle during child setup. Other fixtures change path length, shortcut directories, PATH, PSModulePath and TLS. Compare installed bytes, registration and both shortcuts.|Ordinary redirected folders, no cloud hydration. TLS is set on the local fixture process. No timestamp or publisher service is contacted.|
|Sign-in fails outside a developer profile|Run requestLogin and the real loopback callback with another port occupied. Inject launch, bind and exchange failures. Verify foreground, account identity, reason and next action.|Browser navigation headers, native prompt and Studio are doubles. A Safari or Chrome label represents a request profile only. IPv6-only means IPv4 loopback unavailable.|
|Proxy, authentication or captive portal breaks updates|Use the product update reader with a real Chromium session and local proxy. Check bytes or the refusal reason. Exercise fixed and PAC routing, 407 and 302.|No external login, proxy credentials, enterprise CA installation or signed feed.|
|No GPU, different locale or monitor geometry hides recovery|Launch Electron with software rendering, scale and language flags. Inspect the recovery page DOM and title strip. Linux separately simulates RDP display removal, restore and restart using the real state writer.|Locale and hour-cycle flags are requests to Chromium. The tests do not change global preferences.|
|Clock drift, translation or unsafe app location breaks updating|Check release windows, target selection and Mac ownership/translocation decisions. Update eligibility and first-launch approval are separate checks.|No signing or Gatekeeper exception. Linux also checks NSIS per-user and known-folder declarations.|

Seeded failures are reduced by removing optional inputs and replaying the same failure. The reason contains the reduced assignment. Every discovered single-fault case has a fixed ID. Replay a minimal login failure after building with, for example, `node apps/desktop/tests/regression/env/login.mjs '{"fault":"no-browser"}'`. Reduction probes are diagnostic and do not replace the original attempt.

The runner labels staged setup and login as simulated even on a hosted OS. The Electron cases use a real window or network stack with local data. No result claims packaged or signed evidence. Keep separate validation for actual policy deployment, Windows 10, UAC, VC runtime removal, physical displays, real browser associations, macOS quarantine and signed installers.
