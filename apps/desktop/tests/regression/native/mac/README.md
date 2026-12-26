# macOS native regression

Run only on a disposable GitHub-hosted macos-15 or macos-15-intel desktop. Build the current checkout with the pinned Node and pnpm, then run the following in the repository root.

```sh
export OD_INTERNAL_OUT="$PWD/$(node packaging/internal/output.mjs)"
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
node packaging/internal/build.mjs "darwin-$(node -p process.arch)"
status=0
for round in 1 2; do
  node apps/desktop/tests/regression/native/mac/run.mjs --out results --shard 1/1 --commit "$(git rev-parse HEAD)" || status=1
done
node apps/desktop/tests/regression/native/mac/stability.mjs results || status=1
test "$status" = 0
```

Build the same way in a separate checkout of 4044cb239262a4f4537b43b46c7cd9bc20534c19 (desktop-next-v1.0.0-beta.3) and export its absolute output path as OD_BEFORE_OUT before running the driver. Missing history leaves control rows not-run. The control is a historical tree, so other changes may also differ. Shard 1 owns the desktop. Use separate artifact directories for the two architectures. Reusing an output directory appends attempts. Preserve all screenshot subdirectories alongside results.jsonl.

The install probe copies and verifies the internal ad-hoc bundle and starts its offline guest entry. Offline interactive probes follow journey/mac/editor.mjs and context-menu-smoke.mjs. Stock Electron from the verified runtime ZIP loads the installed dist/electron.js and uses an isolated guest and a local Explore document. No login, generation, production protocol registration or permission grant. The host axis distinguishes this from starting the installed executable. Application identity and signing remain outside interactive coverage.

WindowServer supplies frames, NSPasteboard supplies text and images, and separate AX queries inspect menus. A screenshot of the fixture records the window around each action. These are not full-desktop screenshots or proof of a sheet by themselves. Dock checks compare only the Electron tile at idle, 25%, 75% and clear. Accessibility support is enabled in Electron, not full VoiceOver. The ordinary offline beforeMenu1–3 and afterMenu1–3 checks each open seven menus. They cover context menus only. For each version the first two hosts reopen the menu, press Save Image As via AX, wait for download admission and press the enabled Save button on a sheet or separate panel. Two consecutive AX reads must agree on panel bounds, the isolated folder, the displayed filename and enabled Save. The observer rechecks the destination before AXPress. It never sends Return to save. After the panel closes, the completion event supplies the actual path for destination and byte verification. The result records the safe folder leaf and filename. Unrecognized fields are reported as unknown and never confirmed. The runner retains a masked panel image before pressing Save and refreshes it on failure if the panel is still visible. Only the recognized synthetic fields and Save control are shown. If the panel never appears or capture is unavailable the failure records that limitation and its stage. The third uses a scripted destination and is always marked simulated, even though Chromium writes a real file. This independently checks download bytes and draft retention. No retries suppress failures.

### Real guest Explore crash comparison

Only `native.exploreAX.<platform>` uses the live read-only guest Studio page. It loads the installed unsent, Studio and context-menu modules in the same stock runtime for both builds. It uses a fresh nonpersistent partition, blocks writes, downloads and popups, and keeps only fixed outcome labels and a rendered guest image crop. No page markup or content is logged. The runner must have external read access, accessibility and event posting already authorized.

Each round launches beta.3 seven times for one cold right-click each and the candidate four times for five clicks each. The observer sets AXManualAccessibility on the focused process, waits for Electron accessibility to become active and sends a real CGEvent on a visible image without a warm-up. The offscreen footer must be an inline-size container with auto visibility in beta.3. The candidate uses the product's own CSS. Only a main WebContents render-process-gone event with reason crashed during the right-click counts, including before the menu opens. A preview PID change or missing menu alone cannot qualify. This exercises AXManualAccessibility only. The separate signed-build VoiceOver and AX-off manual trials remain independent. A host timeout cannot establish the control. At least one control crash and all 20 candidate interactions surviving are required. No control crash means invalid with the macOS version. Missing page, changed layout, missing permissions or incomplete sampling means blocked. Inspect the per-round exploreAX.json and results.jsonl together.

Each group owns an isolated profile and process deadline. An offline host timeout records a failure with its last known stage. The live guest comparison treats an unavailable host as blocked. Later groups continue. Compare both attempts by status, evidence type, source, assertion and reason. The stability command reports repeated outcomes independently of success. A repeated failure remains a failure, and a repeatable permission restriction remains blocked. Preserve the complete results file and screenshot directories when retrying.

The internal identity deliberately strips CFBundleURLTypes (packaging/internal/identity.py). The links fixture invokes the activation adapter with synthetic events and observes actual editor restoration. The external URL probe redirects a known target to a local server before invoking the browser. These checks are simulated and do not establish LaunchServices registration. The stock host cannot register the installed app as a login item. The separate loginItem check asserts the install guard. No Apple authorization database is edited.

Task progress requires job-feedback.js. A candidate without that module still tests real download progress via download-feedback.js. A missing task producer remains blocked. A failed notification is retired by the product and cannot be clicked. Notification denial, loopback browser substitution, offline state, proxy failure and wake events injected by the fixture are explicitly simulated. Actual OS delivery requires a matching synthetic filename observed through the Notification Center accessibility tree.

Run one matrix at a time with workflow concurrency and cancellation of superseded runs. Use one job per architecture, with a 25 minute job deadline and both attempts in the same workspace. Check repository Mac availability before submitting a diagnostic run. The shared CI owner should pin OD_BEFORE_OUT to the beta.3 checkout. The driver reads the actual baseline commit from that build directory to avoid silently claiming the wrong control.

## 真机补验单

使用隔离的测试账号、本地 Studio 和合成素材。需系统身份的项目使用经过授权的内部测试安装，不注册生产协议。每步按芯片、版本和轮次保存脱敏截图。无授权或无入口时保留 blocked。

| 项目 | 操作及预期 |
| --- | --- |
| 真实访客 Explore 崩溃对照 | 在独立访客环境加载 Studio，点 Explore inspiration，确认页脚在屏外且仍为 inline-size 容器，旧版为 auto。不要先右键。开启辅助功能，等待至少 2.6 秒，首次右键屏内图片，按 Esc 关菜单。旧版冷启 7 次，候选冷启 4 次每次 5 下。记录系统版本和渲染进程崩溃数。仅浏览，不登录、不生成、不保存网页源码。 |
| 离线普通菜单、另存、剪贴板 | 在系统设置的辅助功能中打开旁白。两个版本每轮各冷启三次，每次右键 7 次，连续跑两轮，在 Explore 保持页脚离屏，输入草稿，右键图片，复制并粘贴到预览，再另存为「风景.svg」。核对图片内容、文件字节和草稿。旁白可读标题和编辑区。选中文字和链接分别右键复制，粘贴到文本编辑核对。 |
| 任务、下载、角标 | 让测试任务和下载分别走到 25%、75%、结束，观察 Dock 条变化和消失。并发时验证下载优先，结束后恢复任务。当前没有角标生产入口，记录需求待确认。 |
| 通知、权限、回原窗口 | 开两个项目，在桌面选项启用通知。由用户允许系统提示，后台完成 A，点击通知只回 A。暂停超过 90 秒无通知。在系统设置的通知中拒绝后重复，任务仍完成且无弹窗。检查启动项受限时给出设置引导。 |
| 文件、拖放、诊断 | 从 Finder 拖一张图进编辑区，再从结果拖出到空目录，对比内容。桌面选项选择下载文件夹，取消一次再确认，下载并点在访达中显示，核对选中项。帮助菜单导出诊断，解压核对 diagnostics.json，取消保存时不留文件。 |
| 菜单、关于、语言、外观、加速 | 切系统语言后重启，核对菜单和关于窗口。用 ⌘+、⌘0 验证缩放及复位。实时切换深浅外观，核对窗口背景。关闭再开启硬件加速，每次重启核对 GPU 合成状态。 |
| 窗口、关闭、退出 | 最小化再还原，缩放再还原，⌃⌘F 进入全屏，在调度中心确认独立空间，退出后核对原位置。移到副屏重启，拔掉副屏后标题栏仍可达。⌘W 关最后一窗，检查 Dock 驻留点，单击重开。⌘Q 应完全退出。 |
| 唤起、单实例、浏览器、登录项 | 在隔离协议已注册的测试包中，冷启动和最小化时各打开一次测试链接，再重复启动。检查只有一个主实例且正确聚焦。点帮助外链由默认浏览器打开。打开开机启动，在系统设置检查登录项，重新登录验证，再关闭还原。 |
| 网络、恢复、Agent | 保留未发文字，切换网络、系统代理、睡眠唤醒和锁屏解锁，逐次核对文字、账号和重试。只终止测试窗口的渲染进程，点重试后可输入。使用隔离 Agent 夹具授权、连接、撤销，检查状态及撤销后拒绝访问。 |
