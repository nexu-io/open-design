# Privacy

## Next desktop shell / 桌面端诊断共享

**此版本没有配置诊断接收地址。** 不启动上报或轮询，也不会仅凭旧的 Sentry 设置联网。帮助菜单中的本机诊断导出仍可使用。下面的流程仅在配置了接收地址的本地验证版启用。

测试版、Beta 版和正式版默认开启同一个诊断与崩溃报告开关。首次使用和旧版升级会先显示说明，选择关闭或关闭弹窗就不发送。明确关闭过的开关保持关闭。组织禁用或设置 `DO_NOT_TRACK=1` 时不启用。可在「桌面选项」随时停发并清除待传记录。保存失败时请重试关闭，强制退出可能导致旧设置在下次启动时恢复。已送达的报告无法从本机撤回。

OpenDesign 用诊断记录定位故障。每 6 小时有新记录才上传，也可以点击「立即上传诊断日志」并将单号给支持人员。每 15 分钟检查一次发给随机安装编号的支持请求，只有选择「仅发送这一次」才额外上传。拒绝或忽略不影响使用或原有定时设置。

每份最多包含最近 24 小时的 64 条桌面操作或错误代码、时间、版本、渠道、系统、架构、联网状态和随机编号。接收服务可见来源 IP。没有作品、输入文字、账号、登录凭据、文件路径、网址、原始错误、堆栈或内存转储。不会自动上传导出的 ZIP 或本地数据库。离线时最多排队 4 份，运行时清理过期记录。服务端拟保留报告 14 天，外部服务尚未启用。

**This build has no diagnostics destination.** It neither reports nor polls, even with legacy Sentry settings. Local export remains available from Help. The following behavior applies to local validation builds with a configured receiver.

Test, beta and stable builds default to sharing diagnostics and crash reports under one switch. A notice appears before reporting on first use or upgrade. Turn sharing off or dismiss the notice to prevent sending. Previous opt-outs stay off. Organization policy and `DO_NOT_TRACK=1` take precedence. Turn off sharing in Desktop Options to stop sending and clear pending reports. Retry if saving fails. A forced quit may restore the previous setting on restart. The app cannot recall delivered reports.

OpenDesign uses these reports for troubleshooting. New records are sent every six hours. Choose Upload diagnostics now to get a reference for support. Every 15 minutes the app checks for support requests addressed to a random installation ID. Only Send once permits that extra report. Declining or ignoring does not affect the app or scheduled sharing.

Each report contains up to 64 desktop steps or error codes from the last 24 hours, times, version, channel, OS, architecture, connectivity and random IDs. The receiver sees your IP. Reports exclude work, typed text, accounts, credentials, paths, URLs, raw errors, stacks and memory dumps. Exported ZIPs and local databases are never uploaded automatically. Up to four reports wait offline. Expired records are pruned while running. Proposed server retention is 14 days. No external service is enabled.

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
