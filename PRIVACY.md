# Privacy

## Next desktop shell / 桌面端稳定性报告

**默认关闭。** 只有打包时配置了核准地址的 Mac 或 Windows x64 测试版和 Beta 版才会显示「桌面选项 → 分享崩溃与稳定性报告」。未配置或地址不匹配时，客户端不收集、不发送。开启后，故障和更新结果报告从此时开始，启动和会话结果从下次冷启动开始。更换产品、渠道、用途或地址需要重新同意。

报告发到公司 Sentry 组织 `refly-ai` 的 `open-design-web` 项目。包含产品、桌面端、版本、渠道、系统和芯片架构、时间、随机会话和事件编号、固定错误代码和次数、启动是否成功、会话如何结束，以及更新包下载和升级的目标版本及结果。安装交接后的升级结果以 24 小时内首次能上报的启动为准。接收方可以看到网络 IP。**服务端保留时间待确认。** 应用自身的异常最多附带 8 个代码帧，包含包内相对文件名、行列、已知函数名和用于定位源码的构建编号。系统崩溃只附类别。不发送作品、提示词、账号、设备标识、网址、本机路径、原始错误、原始堆栈或内存转储。手动导出的诊断压缩包和本机 SQLite 诊断记录不会自动上传。

待发报告保存在本机应用数据目录，检测到断网后丢弃，不在恢复联网后补发。接收端超时也视为断网，因此可能漏报。其余记录满 24 小时失效，在上报程序运行时清理。同一版本的相同故障每天只收一次，重试也占额度。每个应用数据目录的每个渠道滚动一小时最多发送 10 条，达到小时上限后延后发送，仍受过期和队列限制。每天（UTC）最多发送 15 条错误和 40 条结果，超额丢弃。本地保留限额计数，重启和重新授权不会重置。取消勾选即可停发并清空队列，已发送的数据无法撤回。请等保存完成；强制退出或两次本地写入都失败可能让旧授权在重启后恢复，看到提示请重试关闭。

切换应用账号、升级或保留数据重装不会重置额度。测试版和 Beta 版共用同一目录，分别保存授权和额度。不同系统用户、另设数据目录或清空数据后重装会有各自的额度。两份额度合计每天最多 30 条错误和 80 条结果。我们不使用设备标识，无法为整台机器统一计数。

**Off by default.** Only packaged Mac and Windows x64 test and beta builds with the approved address show **Desktop Options → Share crash and stability reports**. A missing or mismatched address disables collection and sending. Errors and update outcomes are eligible after opt-in. Launch and session outcomes start on the next cold launch. Changing product, channel, purpose or destination requires a new opt-in.

Reports go to the company's `open-design-web` project in the `refly-ai` Sentry organization. They include product, desktop surface, version, channel, operating system and architecture, times, random session and event IDs, fixed error codes and counts, launch success or failure, how a session ended, and the target version and outcome of update downloads and upgrades. After installer handoff, the first reporting-capable start within 24 hours determines the upgrade outcome. Sentry sees the source IP. **Server retention is pending confirmation.** App exceptions may include up to 8 code frames with package-relative filenames, lines, columns, known function names and build IDs for source lookup. System crashes carry only a category. Reports exclude work, prompts, accounts, device IDs, URLs, local paths, raw errors, raw stacks and memory dumps. The manual diagnostics ZIP and local SQLite diagnostic records are never uploaded automatically.

The app discards pending reports when it detects a lost connection. It does not replay them on reconnect. A receiver timeout also counts as a disconnect and can leave gaps. Other pending reports expire after 24 hours and are pruned when reporting runs. The same error code and version are admitted once per UTC day. Each channel in an app data directory allows up to 10 items per rolling hour. Further items wait for capacity and can expire or be evicted. Daily limits are 15 error items and 40 result items per UTC day, including retries. Excess items are dropped. Local counters survive restart and changes to consent. Uncheck the setting to stop sending and clear the queue. Sent reports cannot be recalled. Wait for saving to finish. A forced quit or two failed local writes may restore the previous permission on restart. Retry turning it off if warned.

Switching app accounts, upgrading or reinstalling with data intact preserves the limits. Test and beta packages keep separate consent and limits in the same directory. A different OS user, a separate data directory or a clean reinstall after deleting data can give a fresh allowance. Two allowances total up to 30 errors and 80 results per day. We use no device ID to combine counts across directories.

## Web and earlier desktop versions

The following settings, PostHog and device identifier descriptions apply to
the web product and earlier desktop versions, separately from the Next shell.

OpenDesign is **local-first**. Your projects, generated files, and BYOK API
keys stay on your machine. Local project/file workflows remain available when
telemetry services are unreachable; model-backed features still depend on the
runtime or provider you choose.

OpenDesign has two telemetry classes:

- **Product analytics and quality traces** are on by default and can be
  disabled or narrowed under **Settings → Privacy**.
- **Safety and reliability telemetry** is always enabled in builds configured
  with a telemetry destination. It is limited, scrubbed, and used to diagnose
  crashes, startup failures, broken streams, and similar product-health
  failures. The general analytics toggle does not disable this channel.

Forks and development builds without telemetry destination credentials send
neither class.

## Product analytics are opt-out

Usage telemetry is **on by default**. On first run the app shows a privacy
disclosure banner so you can see what is collected before doing anything else.
The banner asks you to choose **Share** or **Don’t share**.
Choosing **Share** keeps product analytics and quality traces enabled; choosing
**Don’t share** disables those optional channels.

You stay in control of the optional channels: the banner points you to
**Settings → Privacy**, where you can toggle the categories below and change
your decision at any time. The safety/reliability exception above is not an
optional product-analytics category.

## What is collected

When optional sharing is enabled, the app may send the following to the Open
Design team. The two Settings controls are **Anonymous metrics** and
**Conversation and tool content**.

- **Anonymous metrics** — run counts, token usage, error rate, and duration.
  This channel also covers product interaction events, page transitions, web
  performance, and privacy-masked session replay. Replay masks every text node
  and input value and blocks embedded iframes, so prompts, keys, project text,
  and generated previews are not recorded as readable screen content.
  Share and comment metrics can include opaque project, share-link and saved-comment
  identifiers, published versions, and interaction results. These metrics do not
  include comment text, author names, full share URLs or credentials.
- **Conversation and tool content** — your prompts, assistant responses, tool
  inputs, tool outputs, prompt-stack context, and attachment/artifact manifest
  metadata needed for quality review. Content is truncated and scrubbed; tool
  payloads known to carry artifact contents are replaced with redaction
  markers. This channel requires both the metrics and content controls to be
  enabled.

Independently of those controls, **safety and reliability telemetry** may send
bounded, scrubbed diagnostics for browser/daemon exceptions, white screens,
long tasks, resource or SSE failures, stuck runs, lifecycle failures, and a
packaged app that crashes before its daemon starts. Typical fields are product
version/channel, OS/runtime facts, failure stage, error type/message/stack, and
timing. Home-directory paths, URL query strings, input text, and other known
sensitive fields are scrubbed before dispatch. Safety reporting is best-effort
and never blocks the core workflow or a failing process's exit.

## What is never collected

- The contents of your generated artifact files.
- Your BYOK API keys, authentication tokens, or other stored credentials.
- Readable prompt, project, or artifact text in privacy-masked session replay.
- Conversation/tool content when the content control is disabled.

Telemetry event payloads do not intentionally include a source IP field, and
free-form content redaction removes IP-address patterns. As with any HTTPS
request, however, the receiving network service sees the connection's source
IP. The configured PostHog service may use it for geographic enrichment such
as country; do not interpret “anonymous” as “the transport cannot observe an
IP address.”

## How telemetry is sent

Product events, masked replay, and safety/reliability events use the configured
[PostHog](https://posthog.com) ingestion endpoint. Browser safety events may go
directly to PostHog's public ingestion API so errors that happen before the
normal analytics client loads are not lost; daemon and packaged-startup events
have equivalent direct safety paths.

When metrics and content sharing are both enabled, detailed run-quality traces
are sent through the OpenDesign telemetry relay to
[Langfuse](https://langfuse.com). Maintainer smoke-test configurations may use
direct Langfuse credentials instead. Public client/relay configuration does
not expose the team's private write credentials.

All transports are best-effort. An unavailable analytics service does not turn
a telemetry failure into a product failure.

## Your anonymous ID

For optional analytics, the app generates a random, opaque installation ID so
related events can be grouped. It is not derived from your name or email.
Safety/reliability paths use an anonymous installation/device identifier when
available and may use a synthetic process/namespace identifier during an
early startup failure.

## Deleting your data

**Settings → Privacy → Delete my data** rotates the local anonymous ID and
disables the optional metrics/content channels. It does not disable the
safety/reliability exception, recall events already received, or synchronously
erase a processor's historical records. Previously received telemetry ages out
under the applicable retention policy.

## Bring your own key

The API keys you configure for coding agents and model providers are stored
locally and used by the local app/daemon to call the provider you selected.
They are not telemetry fields and are never sent to the OpenDesign team.

## OpenDesign AMR

“OpenDesign AMR” is OpenDesign’s official, first-party model service. Because
the two are part of the same product family operated by the same team, we may
share information between them as needed to provide, connect, and improve the
combined experience — for example, to recognize that you arrived from Open
Design, to help you get set up, and to keep the products working well together.
This sharing is between our own products, not with unrelated third parties, and
any data involved still follows the controls described on this page.

## Changes to this page

This document tracks the data handling of the shipped app. When the telemetry
behavior changes, this page is updated alongside it. For questions, open a
[GitHub Discussion](https://github.com/nexu-io/open-design/discussions).
