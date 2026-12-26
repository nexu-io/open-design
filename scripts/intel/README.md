# Intel update exercise

Only pushes to `heggria/beta4-intel-rehearsal` run this workflow. An ordinary push runs static checks and loopback tests. A head commit containing `[intel-smoke]` downloads the public Intel beta.3 DMG and SHA256SUMS anonymously. The published digest must match both the pinned value and the downloaded image. The smoke verifies the bundle, uses Finder to copy from the quarantined read-only image, checks the installed quarantine attribute and opens the installed app. It checks About, a native setting, the signed-out Create editor and Help → Check for updates… against GitHub. It never accepts an update. The public run cannot prove that the rehearsal ZIP opens, that unsent text pauses an install, or that the app updates and restarts.

## First launch and failure evidence

Both jobs require the reviewed bundle ID, bundle URL and executable under `/Applications/OpenDesign.app`. The first window has a 180-second deadline. A normal Gatekeeper Open prompt is captured before clicking Open. Never remove quarantine, override a denial, or work around unavailable Finder automation. A rejection or damage alert is a package failure. If public beta.3 opens and the rehearsal package cannot open with the same checks, classify the rehearsal package as failed and investigate it before another attempt.

On a fresh runner with no account or receiver key, first-launch failures include a desktop capture, window owners, process names and paths, CoreServicesUIAgent controls, mounts, quarantine, assessment and the last five minutes of policy logs. Check the application executable and bundle URL together with any AppTranslocation mount. A surviving process alone does not identify the cause. The evidence directory excludes packages, profiles and receiver material. Each check logs its start, outcome and elapsed time. The launcher terminates outstanding children on failure and exits explicitly before artifact upload.

## Signed run

Use the approved Intel ZIP digest from an independent source. In a clean checkout of the branch, with the verified lowercase digest in SHA256, run once.

```sh
set -eu
test "$(git branch --show-current)" = heggria/beta4-intel-rehearsal
test -z "$(git status --porcelain)"
printf '%s\n' "$SHA256" | grep -Ex '[0-9a-f]{64}' >/dev/null
printf '%s\n' "$SHA256" > scripts/intel/999.sha256
git add scripts/intel/999.sha256
git commit -m 'Pin verified Intel input [run-intel-rehearsal]'
git push origin HEAD:refs/heads/heggria/beta4-intel-rehearsal
```

Match the push SHA and first attempt before downloading the public recipient. Set RUN to that run ID, WORK to a fresh restricted directory and ZIP to the verified input. Use OpenSSL 3.

```sh
umask 077
gh run download "$RUN" -n intel-recipient -D "$WORK/recipient"
name=$(cat "$WORK/recipient/filename")
printf '%s\n' "$name" | grep -Ex '[a-f0-9]{32}' >/dev/null
test "$(shasum -a 256 "$ZIP" | cut -d' ' -f1)" = "$(cat scripts/intel/999.sha256)"
"$(brew --prefix openssl@3)/bin/openssl" cms -encrypt -binary -aes-256-gcm -keyid -outform DER \
  -in "$ZIP" -out "$WORK/$name" -recip "$WORK/recipient/receiver.pem" -keyopt rsa_padding_mode:oaep
```

Use the authorized test publisher to serve only that encrypted file at the test root under its random filename. The runner polls every 15 seconds for up to 25 minutes including transfer. No redirects. Arrange the zero-byte feed before making the encrypted file available. Start timing empty **after** the encrypted upload finishes. Allow extra time for transfer, system assessment and the first launch. Serve HTTP 200 and disable caching. Use one exclusive feed and keep the same bytes throughout each check.

| Feed | Hold | Required observation |
| --- | --- | --- |
| empty | At least 6 minutes, preferably 9 after upload | Generic update check failure |
| expired | At least 6 minutes | Date warning |
| paused | At least 6 minutes | No updates, signed sequence recorded |
| valid | Until job completion | Fresh higher sequence, unpaused, 100% Darwin, Intel .1000 target |

Each feed wait expires after 15 minutes. Use a fresh valid sequence above the paused checkpoint. Keep the target ZIP available for two downloads. The first restart request with a marker should pause. After exact readback the driver clears Create through the keyboard and requests the update again. A separate process loads the installed shell store from each verified version using an isolated database. This does not prove a UI draft survived. No account is used.

Read `intel-evidence/result.json` and the named application-window captures. A missing report, a failed job, or a missing verified restart is a failed exercise. An inaccessible guest editor leaves the associated UI checks untested. Negative checks observe updater staging and replacement paths, the app inode and PID, and the native message. They do not measure traffic at the server. On failure inspect recovery evidence before any manual intervention. Never rerun a signed attempt. Remove the encrypted delivery and restore the test feed through the authorized publisher.

## Local checks

After installing locked dependencies and building with the pinned Node version, run `node --test scripts/intel/handoff.test.mjs`. The fixtures use disposable keys, signed synthetic feeds, a ZIP with no executable and a loopback server.
