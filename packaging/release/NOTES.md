# OpenDesign 1.0.0-beta.5

## What’s new

- **Better groundwork for Windows updates.** We changed how OpenDesign restarts to install an update on Windows. The full in-app update hasn’t been verified in a signed build, so you may need to run the next installer yourself.
- **You can check where your installer came from.** GitHub now provides a build record for each download. See the verification steps below.

## Crash and stability reports

Reporting isn’t available in this beta. OpenDesign doesn’t send crash or stability reports.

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

On an earlier beta, quit OpenDesign and replace only this beta using the DMG. Beta.5 isn’t offered through **Help → Check for updates…** yet.

### Windows 11 x64

**On Windows beta.3 or beta.4, in-app updates don’t work.** Quit OpenDesign and run the beta.5 installer manually once. Your projects and settings are preserved. The next update after beta.5 may also need a manual install.

Download `OpenDesign-1.0.0-beta.5-win32-x64.exe`.

- SmartScreen may block the first run. Choose **More info → Run anyway** only after checking the file’s properties for both a valid digital signature and an exact match with the publisher named in the **windowsPublisher** field of the [signing record](https://github.com/nexu-io/open-design/blob/desktop-next-v1.0.0-beta.5/packaging/rehearsal/public.json).
- If the signature is missing or invalid, the signer differs, or **Run anyway** is unavailable, stop and contact support. Keep system protections enabled.
- Setup installs **OpenDesign** for the current user only. If the name is taken in Start or on the desktop, both shortcuts use **OpenDesign (Desktop)**, possibly with a number.
- To update, quit OpenDesign and run the newer installer. Setup won’t reinstall the same version or downgrade.
- If installation stops unexpectedly, keep the files and contact support. **Do not uninstall first.**
- To uninstall, quit and check the OpenDesign version under **Settings → Apps → Installed apps**. Local projects and settings stay in `%APPDATA%\OpenDesign Next Test`.

## Test coverage

Checked with the signed beta.5 installers before release:

- Signatures on all three downloads, plus Apple notarization on Mac.
- Installing, opening and quitting on Apple silicon and Windows 11 x64, and keeping settings when installing over beta.4.

Not tested:

- Signing in, switching accounts, and creating, editing and exporting your work.
- Updating from within the app, including staged rollout and withdrawal. On Windows, restarting to install an update hasn’t been verified end to end.
- Intel Mac on a physical computer.
- Physical Windows computers. Windows checks used a virtual machine.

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
