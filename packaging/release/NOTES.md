# OpenDesign 1.0.0-beta.4

## What’s new

- Open Studio projects in separate windows with **New Window**. Choose **Continue Last Project** to reopen your last project after OpenDesign checks that your account still has access.
- On Mac, OpenDesign keeps running in the background when you close the last window, so your downloads continue. Click the Dock icon to return to the same window. To quit OpenDesign completely, choose **OpenDesign → Quit** or press **⌘Q**.
- OpenDesign checks for unsent text before you close a project, switch accounts or restart for an update. You can cancel and return to your work.
- If a Studio page fails to load, you can retry it. After a session expires, signing back in with the same account lets OpenDesign try to restore your open projects.
- Update checks now use your system proxy. OpenDesign checks again before restarting to install an update.
- When OpenDesign can’t save local data, it prompts you to check available disk space and try again.

## Install or update

Starting with 1.0.0-beta.5, verify your download with `gh attestation verify FILE -R nexu-io/open-design` (replace `FILE` with the installer name). Beta.4 has no GitHub attestations.

### Mac

On macOS 13 or later, check **About This Mac** to choose your download.

- Apple silicon — `OpenDesign-1.0.0-beta.4-darwin-arm64.dmg`
- Intel — `OpenDesign-1.0.0-beta.4-darwin-x64.dmg`

Drag OpenDesign to Applications, eject the disk image and open the installed app. If you’re unsure which copy is already there, use a separate folder inside Applications.

On an earlier beta, use **Help → Check for updates…** and **Restart and update** when available for your chip. Or quit and replace only this beta using the DMG.

### Windows 11 x64

Download `OpenDesign-1.0.0-beta.4-win32-x64.exe`.

- SmartScreen may block the first run. Choose **More info → Run anyway** only after checking the file’s properties for both a valid digital signature and an exact match with the publisher named in the **windowsPublisher** field of the [signing record](https://github.com/nexu-io/open-design/blob/desktop-next-v1.0.0-beta.4/packaging/rehearsal/public.json).
- If the signature is missing or invalid, the signer differs, or **Run anyway** is unavailable, stop and contact support. Keep system protections enabled.
- Setup installs **OpenDesign** for the current user only. If the name is taken in Start or on the desktop, both shortcuts use **OpenDesign (Desktop)**, possibly with a number.
- To check for a newer version, use **Help → Check for updates…** or quit and run the newer installer. Setup won’t reinstall the same version or downgrade.
- If installation stops unexpectedly, keep the files and contact support. **Do not uninstall first.**
- To uninstall, quit and check the OpenDesign version under **Settings → Apps → Installed apps**. Local projects and settings stay in `%APPDATA%\OpenDesign Next Test`.

## Known limitations

- If you quit while a page is still loading, OpenDesign asks you to confirm even if you haven’t typed anything. Choose to leave and OpenDesign quits as usual.
- If a page fails to load just as you quit, OpenDesign may cancel the request and show a message. Try quitting again.
- Selecting **Retry** after a page crashes discards any unsent text on that page.
- On the home, creation and chat pages, closing a window or switching accounts won’t trigger a warning if you’ve added attachments without typing anything. A future web update will address this.
- The warning may miss the last few characters you type as you confirm leaving, while a page is loading or before you finish choosing characters with an input method.
- If a page changes its layout and replaces the text box, warnings about unsent text may stop appearing. A future web update will address this.
- Some links to your work now open in your default browser. If you’re signed out there or using a different account, you may be asked to sign in or see an access denied message.
- **Windows** — If you’ve added files to the installation folder, the upgrade stops and leaves those files and the previous version intact. Move your files out and try again. If the installer or temporary folder has a very long path, use a shorter one. Setup displays a message and stops if your organization blocks PowerShell.
- **Mac** — OpenDesign can’t start if a folder in its installation path contains a backslash (`\`). Move the app to Applications.
- **Mac** — If you resize a window or snap it to the edge of the screen, it may return to its previous size after you enter and exit full screen.
- **Mac** — If you have two project windows open and close one, you may need to click the text box in the remaining window before you can type. Your unsent text is still there.
- For some sign-in failures, OpenDesign can only suggest checking your network connection.
