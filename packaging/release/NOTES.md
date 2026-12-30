# OpenDesign 1.0.0-beta.7

## What’s new

- **Pick up where you left off.** **File → Continue Last Project** now reopens your latest chat, Design project or TV project, including after you restart OpenDesign.
- **Windows** — After you sign in through your browser, OpenDesign comes back to the front. If Windows blocks that, its taskbar button flashes until you switch to it.
- **Windows** — New windows open slightly offset, so they no longer cover the window you opened them from.
- **Windows and Mac** — If your work changes while OpenDesign is asking you to confirm sign-in, it now tells you that sign-in was interrupted so you can review your work and try again.
- **Save As** dialogs show a clear title in your language instead of a web address.

## Crash and stability reports

**Reports are optional and off by default.** To share reports, open the following menu and choose **Allow** in the **Share stability reports?** dialog.

- **Mac** — OpenDesign → Desktop Options → Share crash and stability reports
- **Windows** — File → Desktop Options → Share crash and stability reports

OpenDesign saves your choice in the desktop app’s settings on this computer. Switching OpenDesign accounts won’t change it or prompt you again.

If you opt in, OpenDesign sends reports to Sentry. Reports include the app version, release channel, operating system, processor architecture, error counts and crash categories. They use actual dates and times for events and session starts. Random IDs can link reports from the same session. App errors can include up to eight locations in OpenDesign’s own code, with package file names, function names, line and column numbers and build IDs.

Update reports include the target version and the results of downloads and upgrades. Starting with your next launch, OpenDesign tries to report whether the app opened successfully and how the session ended. Launch reports identify the launch as a cold start. Some reports may never be sent if you’re offline, a reporting limit is reached or the reports expire.

Desktop reports exclude text you type, file contents, local file paths and account details. Sentry sees the source IP address of each request. We ask Sentry to keep your IP address and location out of desktop crash reports.

**To stop sharing**, uncheck **Share crash and stability reports** in the same menu. If OpenDesign can’t confirm it saved your choice, select **Retry turning off stability reports** there. Otherwise, reporting may resume after a restart. Reports already sent can’t be recalled.

**Web diagnostics are separate.** Web pages inside OpenDesign may still send diagnostics to Sentry, including your account ID. Sentry can also see the source IP address of each request. The desktop setting doesn’t control web diagnostics.

## Install or update

**If you’re using beta.6 or earlier, quit OpenDesign and install beta.7 manually from this release page.** **Help → Check for updates…** may say that the update manifest or package is missing from the server. You can close the message and keep using the app.

Download the installer for your computer and `SHA256SUMS` from this release. Replace `FILE` with the installer’s filename. Run `shasum -a 256 FILE` on Mac or `Get-FileHash -Algorithm SHA256 FILE` in Windows PowerShell. Compare the result with the line for your file in `SHA256SUMS`.

Then use a recent version of the GitHub CLI to verify that the installer came from OpenDesign’s release workflow.

```sh
gh attestation verify FILE -R nexu-io/open-design --signer-workflow nexu-io/open-design/.github/workflows/next-beta-proof.yml --source-ref refs/heads/next-beta-publish --deny-self-hosted-runners
```

If the checksum differs or GitHub can’t verify the file, stop before installing and contact support.

### Mac

On macOS 13 or later, check **About This Mac** to choose your download.

- Apple silicon — `OpenDesign-1.0.0-beta.7-darwin-arm64.dmg`
- Intel — `OpenDesign-1.0.0-beta.7-darwin-x64.dmg`

Drag OpenDesign to Applications, eject the disk image and open the installed app. If you’re unsure which copy is already there, use a separate folder inside Applications.

If you’re upgrading, replace only your existing beta copy.

### Windows 11 x64

Download `OpenDesign-1.0.0-beta.7-win32-x64.exe`.

- SmartScreen may block the first run. Choose **More info → Run anyway** only after checking the file’s properties for both a valid digital signature and an exact match with the publisher named in the **windowsPublisher** field of the [signing record](https://github.com/nexu-io/open-design/blob/desktop-next-v1.0.0-beta.7/packaging/rehearsal/public.json).
- If the signature is missing or invalid, the signer differs, or **Run anyway** is unavailable, stop and contact support. Keep system protections enabled.
- Setup installs **OpenDesign** for the current user only. If the name is taken in Start or on the desktop, both shortcuts use **OpenDesign (Desktop)**, possibly with a number.
- To update, quit OpenDesign and run the newer installer. Setup won’t reinstall the same version or downgrade.
- If installation stops unexpectedly, keep the files and contact support. **Do not uninstall first.**
- To uninstall, quit and check the OpenDesign version under **Settings → Apps → Installed apps**. Local projects and settings stay in `%APPDATA%\OpenDesign Next Test`.

## Test coverage

The following hadn’t been tested in the signed beta.7 installers when these notes were written.

- Signing in, switching accounts, and creating, editing and exporting your work.
- Updating from within the app, including staged rollout and withdrawal. On Windows, restarting to install an update hasn’t been verified end to end.
- Intel Mac on a physical computer.
- Physical Windows computers.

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
