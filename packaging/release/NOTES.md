# OpenDesign 1.0.0-beta.5

## What’s new

- **Windows now supports automatic updates.** OpenDesign checks for updates and downloads them for you. When you’re ready, choose **Restart and update**.
- **Updates can reach people at different times.** We can offer an update to a small group first or withdraw it if something goes wrong. If an update disappears before you install it, keep using your current version and check again later.
- **You can check where your installer came from.** GitHub now provides a build record for each download. See the verification steps below.

## Optional crash and stability reports

Reporting is **off by default**. On Mac, open **OpenDesign → Desktop Options**. On Windows, open **File → Desktop Options**. Select **Share crash and stability reports** to opt in. Clear the same checkbox to stop sharing. If the option is missing, reporting is unavailable in your copy.

If you opt in, OpenDesign sends reports to Sentry. They include error codes and counts, app version, release channel, operating system, processor type, times, random IDs and the results of update downloads and installations. Starting with your next launch, it also reports whether the app opened and how each session ended. An app error can include up to eight locations in OpenDesign’s own code, with file and function names, line and column numbers and build IDs.

Reports exclude your work, account details, local file paths and device IDs. Sentry can see your IP address. We haven’t confirmed how long Sentry keeps reports. Unsent reports expire locally after 24 hours. Turning reporting off can’t recall reports already sent.

## Install or update

Download the installer for your computer and `SHA256SUMS` from this release. Replace `FILE` with the installer’s filename. Run `shasum -a 256 FILE` on Mac or `Get-FileHash -Algorithm SHA256 FILE` in Windows PowerShell. Compare the result with the line for your file in `SHA256SUMS`.

Then use a recent version of the GitHub CLI to verify that the installer came from OpenDesign’s release workflow.

```sh
gh attestation verify FILE -R nexu-io/open-design --signer-workflow nexu-io/open-design/.github/workflows/next-beta-proof.yml --source-ref refs/heads/next-beta-publish --deny-self-hosted-runners
```

If the checksum differs or GitHub can’t verify the file, stop before installing and contact support.

### Mac

On macOS 13 or later, check **About This Mac** to choose your download.

- Apple silicon — `OpenDesign-1.0.0-beta.5-darwin-arm64.dmg`
- Intel — `OpenDesign-1.0.0-beta.5-darwin-x64.dmg`

Drag OpenDesign to Applications, eject the disk image and open the installed app. If you’re unsure which copy is already there, use a separate folder inside Applications.

On an earlier beta, use **Help → Check for updates…** and **Restart and update** when available for your chip. Or quit and replace only this beta using the DMG.

### Windows 11 x64

**On Windows beta.3 or beta.4, in-app updates don’t work.** Quit OpenDesign and run the beta.5 installer manually once. Your projects and settings are preserved. Starting with beta.5, you can install future updates from within OpenDesign.

Download `OpenDesign-1.0.0-beta.5-win32-x64.exe`.

- SmartScreen may block the first run. Choose **More info → Run anyway** only after checking the file’s properties for both a valid digital signature and an exact match with the publisher named in the **windowsPublisher** field of the [signing record](https://github.com/nexu-io/open-design/blob/desktop-next-v1.0.0-beta.5/packaging/rehearsal/public.json).
- If the signature is missing or invalid, the signer differs, or **Run anyway** is unavailable, stop and contact support. Keep system protections enabled.
- Setup installs **OpenDesign** for the current user only. If the name is taken in Start or on the desktop, both shortcuts use **OpenDesign (Desktop)**, possibly with a number.
- To check for a newer version, use **Help → Check for updates…** or quit and run the newer installer. Setup won’t reinstall the same version or downgrade.
- If installation stops unexpectedly, keep the files and contact support. **Do not uninstall first.**
- To uninstall, quit and check the OpenDesign version under **Settings → Apps → Installed apps**. Local projects and settings stay in `%APPDATA%\OpenDesign Next Test`.

## Test coverage

- Signed beta.5 installation and upgrade from beta.4 on Apple silicon, Intel Mac and Windows 11 x64 — not tested.
- Automatic updates, staged rollout, withdrawal and optional reporting in signed beta.5 builds — not tested.
- Verification of the published beta.5 downloads — not tested.

## Known limitations

- If you quit while a page is still loading, OpenDesign asks you to confirm even if you haven’t typed anything. Choose to leave and OpenDesign quits as usual.
- If a page fails to load just as you quit, OpenDesign may cancel the request and show a message. Try quitting again.
- Selecting **Retry** after a page crashes discards any unsent text on that page.
- On the home, creation and chat pages, closing a window or switching accounts won’t trigger a warning if you’ve added attachments without typing anything.
- The warning may miss the last few characters you type as you confirm leaving, while a page is loading or before you finish choosing characters with an input method.
- If a page changes its layout and replaces the text box, warnings about unsent text may stop appearing.
- Some links to your work now open in your default browser. If you’re signed out there or using a different account, you may be asked to sign in or see an access denied message.
- **Windows** — If you’ve added files to the installation folder, the upgrade stops and leaves those files and the previous version intact. Move your files out and try again. If the installer or temporary folder has a very long path, use a shorter one. Setup displays a message and stops if your organization blocks PowerShell.
- **Mac** — OpenDesign can’t start if a folder in its installation path contains a backslash (`\`). Move the app to Applications.
- **Mac** — If you resize a window or snap it to the edge of the screen, it may return to its previous size after you enter and exit full screen.
- **Mac** — If you have two project windows open and close one, you may need to click the text box in the remaining window before you can type. Your unsent text is still there.
- For some sign-in failures, OpenDesign can only suggest checking your network connection.
