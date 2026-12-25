# OpenDesign 1.0.0-beta.3

## What’s new

- **First Windows beta** — Tested only on virtual machines so far, with no results yet from physical PCs. Please report any problems.
- **Downloads** — When quitting or switching accounts, the default is to wait for downloads to finish. Cancel interrupted downloads even offline, or reconnect to resume supported files.
- **Project recovery** — If your session expires, sign back in with the same account so OpenDesign can try to reopen your Studio project.
- **Updates** — Manual checks now explain network, disk space and verification errors. If OpenDesign recorded an unfinished update, the next normal launch offers **Retry** or **Later**.
- **Desktop Options** — Find this menu under **OpenDesign** on Mac or **File** on Windows. Choose a download folder or switch languages (System, Simplified Chinese or English) with a restart.
- Startup update checks are on by default and quit confirmation is off. Change either in Desktop Options.

## Install or update

### Mac

On macOS 13 or later, check **About This Mac** to choose your download.

- Apple silicon — `OpenDesign-1.0.0-beta.3-darwin-arm64.dmg`
- Intel — `OpenDesign-1.0.0-beta.3-darwin-x64.dmg` (hands-on testing on an Intel Mac is still pending)

Drag OpenDesign to Applications, eject the disk image and open the installed app. If you’re unsure which copy is already there, use a separate folder inside Applications.

On beta.1 or beta.2, use **Help → Check for updates…** and **Restart and update** when available for your chip. Or quit and replace only this beta using the DMG.

### Windows 11 x64

Download `OpenDesign-1.0.0-beta.3-win32-x64.exe`.

- SmartScreen may block the first run. Choose **More info → Run anyway** only after checking the file’s properties for both a valid digital signature and the exact signer **上海智启心源人工智能科技有限公司**.
- If the signature is missing or invalid, the signer differs, or **Run anyway** is unavailable, stop and contact support. Keep system protections enabled.
- Setup installs **OpenDesign** for the current user only. If the name is taken in Start or on the desktop, both shortcuts use **OpenDesign (Desktop)**, possibly with a number.
- For future versions, use **Help → Check for updates…** or quit and run the newer installer. Setup won’t reinstall the same version or downgrade.
- If installation stops unexpectedly, keep the files and contact support. **Do not uninstall first.**
- To uninstall, quit and check the OpenDesign version under **Settings → Apps → Installed apps**. Local projects and settings stay in `%APPDATA%\OpenDesign Next Test`.

## Good to know

- You can keep the older **Open Design** app. This beta won’t automatically import its local projects.
- Confirming **Switch Account…** signs your browser out of Studio even if you cancel afterward. Send important text first because a force quit or power outage can erase unsent text.
- If an update leaves the app unable to start, keep the app and its data and contact support. Older backups may not read newer drafts.
- **Help → Connect a local agent** works with installed copies of Claude Code and Codex in normal mode. Configuration backups may contain sensitive information, so keep them private.
- Include your OS, chip and steps to reproduce the problem. Review the file from **Help → Export diagnostics** before sharing it privately with support.
