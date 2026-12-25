# OpenDesign 1.0.0-beta.3 测试版

## 这次有什么新变化

- **下载时更容易保住文件。** 退出或切换账号时，如果还有下载没完成，默认会让你等一等。等下载完成后，再退出或切换即可。连续导出多个文件时，部分下载会排队，逐个询问保存位置。队列满了，请稍后再试。
- **断网后可以选择下一步。** 看到「下载中断」时，即使离线也可以立即取消，或在联网后继续。如果文件不支持续传，可能需要从头下载或重新导出。
- **登录过期后更容易回到项目。** 打开 Studio 项目时如果提示登录过期，按提示在默认浏览器里用原账号重新登录，客户端会尝试带你回到这个项目。换成其他账号时不会带过去。
- **更新失败时有更多提示。** 手动检查更新时，客户端会区分网络、磁盘空间和验证问题。如果安装没完成且留有记录，下次正常打开会提示你重试或以后再说。在安全模式下，请先正常重启应用。
- **桌面选项更多了。** Mac 选「OpenDesign → 桌面选项」，Windows 选「文件 → 桌面选项」。可以选择跟随系统、简体中文或 English（重启生效），更改下载位置，设置启动时检查更新（默认开启）和退出前确认（默认关闭）。窗口底色会跟随 Studio 支持的浅色和深色主题。「帮助」里可以查看更新日志、提交反馈和加入社区。

## Mac 安装与升级

请使用 macOS 13 或更新版本。在「关于本机」查看芯片，Apple 芯片选 `OpenDesign-1.0.0-beta.3-darwin-arm64.dmg`，Intel 选 `OpenDesign-1.0.0-beta.3-darwin-x64.dmg`。Intel 版尚未在 Intel 真机上完成使用验证。

- 首次安装请打开 DMG，把 OpenDesign 拖到「应用程序」，推出磁盘映像，再从「应用程序」打开。已有不确定来源的同名应用时，请把新版放在「应用程序」下的单独文件夹里，别覆盖原应用。
- 已装 beta.1 或 beta.2 可以直接升到 beta.3。对应芯片的更新开放后，在「帮助 → 检查更新…」里检查，下载完选「重启并更新」。也可以先退出，再用对应的 DMG 手动替换你确认过的这个测试版。
- 卸载时请先退出，只把这个测试版移到废纸篓。

## Windows 安装与升级

这是 Windows 的首个公开测试版。目前只在虚拟机上验证过，还没有实体电脑的测试结果。遇到问题请反馈。请在 Windows 11 x64 上下载 `OpenDesign-1.0.0-beta.3-win32-x64.exe`。首次运行时，SmartScreen 可能会拦截安装包。请先在文件属性里确认数字签名有效，且签名者是「上海智启心源人工智能科技有限公司」。两项都确认后，才可点「更多信息 → 仍要运行」。如果签名缺失或无效、签名者不符，或没有「仍要运行」，请停下并联系支持。请保持系统保护开启。

- 用平时的 Windows 账号双击安装包。安装完成后，从开始菜单或桌面的「OpenDesign」打开。如果任一处已有同名快捷方式，两处都请找「OpenDesign (Desktop)」，末尾可能有数字。只为当前用户安装。已安装相同版本时，退出应用再运行安装包可以选择直接打开，不能用它覆盖修复或降级。
- 以后有更高版本开放更新时，可以在「帮助 → 检查更新…」里检查，或退出应用后运行新版安装包。如果安装中断，请保留原文件和数据，联系支持，不要先卸载。
- 卸载请先退出，在「设置 → 应用 → 已安装的应用」里找到「OpenDesign」，核对版本号后再卸载。本机项目和设置会保留在 `%APPDATA%\OpenDesign Next Test`。

## 使用前请留意

- 老版 **Open Design**（中间有空格）可以保留。本版不会自动迁移老版的本地项目。登录后可以查看云端项目。
- 登录使用默认浏览器。点「换账号…」并确认后，浏览器会先退出 Studio，中途取消也不会恢复。共用电脑时，退出客户端账号后也请检查浏览器里的登录状态。重要文字请先发送，强制退出或断电可能丢失未发送的内容。
- 如果网页提供「打开客户端」链接，它只能唤起主窗口，不能直接定位作品。Mac 上如果多个应用声明了同一种链接，系统会决定打开哪一个。如果打开了其他应用，请关闭它，从安装位置手动打开 OpenDesign 并反馈。AI 回复里的链接如果点不开，可右键查看是否有「在浏览器打开」。
- 更新下载后，由你决定何时重启。查不到新版时，可稍后重试或从本发布页手动安装。如果更新后打不开，请保留应用和数据，不要自行运行旧备份，旧版可能读不了新草稿。
- 建议选本机可写的下载文件夹。所选位置失效时会尝试改用系统下载目录。应用窗口在后台时可收到下载完成通知，本版没有生成任务完成通知，也不会自动发送桌面崩溃与稳定性报告。
- 在正常模式下，选「帮助 → 连接本机 Agent」可以连接已安装的 Claude Code 或 Codex。请先查看要改的配置，登录时核对浏览器账号。Claude Code 需在工具中输入 `/mcp` 完成登录。生成素材前请核对服务的积分消耗。连接超时请重试，断开本机连接后请另行核对授权状态。配置备份可能含敏感信息，请勿分享。
- 反馈时请写上 beta.3、操作系统、芯片和复现步骤。可通过「帮助 → 导出诊断信息」保存诊断文件，检查后私下交给支持人员。请勿附带密码、验证码或私人作品。

---

# OpenDesign 1.0.0-beta.3

## What’s new

- **Keep downloads running.** If you quit or switch accounts with downloads pending, the default option is to wait. Quit or switch again once they finish. For some exports, the app queues the files and asks where to save each one in turn. If the queue is full, try again later.
- **Recover from an interruption.** When you see “Download interrupted,” you can cancel immediately, even offline, or resume once you’re back online. If the file can’t be resumed, you may need to download it again or repeat the export.
- **Return to a project after your session expires.** If Studio asks you to sign in again when opening a project, use the same account in your default browser. The app will try to reopen that project. It won’t carry the project over to a different account.
- **See why an update failed.** Manual checks distinguish network, disk space and verification problems. If an unfinished installation was recorded, the next normal launch offers Retry or Later. In safe mode, restart the app normally first.
- **Customize the desktop app.** Choose OpenDesign → Desktop Options on Mac or File → Desktop Options on Windows. Select System, 简体中文 (Simplified Chinese) or English (applied after restart), choose a download location, and change startup update checks (on by default) and quit confirmation (off by default). The window background follows supported light and dark Studio themes. Help now includes release notes, feedback and community links.

## Install or update on Mac

Use macOS 13 or later. In About This Mac, check your chip. Choose `OpenDesign-1.0.0-beta.3-darwin-arm64.dmg` for Apple silicon or `OpenDesign-1.0.0-beta.3-darwin-x64.dmg` for Intel. Hands-on testing on an Intel Mac is still pending.

- For a first install, open the DMG, drag OpenDesign to Applications, eject the disk image, then open the app from Applications. If you’re unsure which app already has that name, use a separate folder inside Applications so you keep both copies.
- You can go directly from beta.1 or beta.2 to beta.3. Once updates are available for your chip, choose Help → Check for updates…, then Restart and update after the download finishes. You can also quit the app and use the matching DMG to replace only the copy you’ve identified as this beta.
- To uninstall, quit and move only this beta to the Trash.

## Install or update on Windows

This is the first public Windows beta. We’ve tested it only on virtual machines so far. We don’t yet have results from physical PCs. Please report any problems. On Windows 11 x64, download `OpenDesign-1.0.0-beta.3-win32-x64.exe`. SmartScreen may block the installer the first time you run it. First, open the file’s properties and verify that the digital signature is valid and the signer is “上海智启心源人工智能科技有限公司”. Only after both checks pass, choose More info → Run anyway. If the signature is missing or invalid, the signer differs, or Run anyway is unavailable, stop and contact support. Keep system protections enabled.

- Double-click the installer using your usual Windows account. Launch “OpenDesign” from Start or the desktop. If the name is taken in either place, look for “OpenDesign (Desktop)” in both places. It may end in a number. Only your Windows account gets the app. If the same version is already installed, running Setup after quitting lets you open it. Setup doesn’t overwrite the same version or install an older one.
- Once a newer version is available, choose Help → Check for updates… or quit and run the newer installer. If installation is interrupted, keep the original files and data and contact support. Do not uninstall first.
- To uninstall, quit and find “OpenDesign” under Settings → Apps → Installed apps. Check the version before removing it. Local projects and settings stay in `%APPDATA%\OpenDesign Next Test`.

## Before you start

- You can keep the older **Open Design** app (with a space). This beta doesn’t automatically import its local projects. Sign in to see cloud projects.
- Sign-in uses your default browser. Confirming Switch Account… signs the browser out of Studio first. Canceling later won’t restore that session. On a shared computer, check the browser after signing out of the app. Send important text first. A force quit or power outage can erase unsent text.
- Where available, a website link can bring the main window forward. It won’t open a specific project. If multiple apps register the same link on a Mac, macOS chooses which one opens. If another app opens, close it, launch OpenDesign manually and let us know. If a link in an AI reply won’t open, right-click it and look for Open in Browser.
- After an update downloads, you decide when to restart. If no update appears, try again later or install from this release page. If the app won’t open after an update, keep the app and its data. Don’t launch a backup yourself. Older versions may not read newer drafts.
- Choose a writable local folder for downloads. If it becomes unavailable, the app tries the system Downloads folder. You can get download notifications when the app is in the background. This beta doesn’t notify you when generation tasks finish or automatically send desktop crash and stability reports.
- In normal mode, under Help → Connect a local agent, you can connect an installed copy of Claude Code or Codex. Review the proposed configuration changes and check the account in your browser. In Claude Code, enter `/mcp` to finish signing in. Check the service’s credit costs before generating assets. Retry if the connection times out. After disconnecting locally, check your authorization separately. Configuration backups may contain sensitive information. Keep them private.
- When reporting a problem, include beta.3, your operating system, chip and steps to reproduce it. You can save a file under Help → Export diagnostics, review it and share it privately with support. Leave out passwords, verification codes and private work.
