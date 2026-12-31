---
title: "Open Design 0.27.4 — 更平滑的更新介绍体验"
description: "面向 0.27 版本线的轻量补丁：消除更新后“新版本介绍”弹窗的封面闪烁，并新增印尼语入门与贡献文档。"
---

0.27.4 是面向 0.27 版本线的轻量体验补丁。没有新增界面，聚焦于升级后更顺滑的首次展示体验，并补充了印尼语文档。

## 🐛 修复

- **更新介绍弹窗不再先露白框再闪图。** What's New 弹窗现在会先预加载封面图并等待解码完成后再一次性呈现，弱网或冷缓存下不再出现空白占位与布局跳动；若封面图加载失败或超过 2.5 秒未完成，会干净降级为纯文本布局且后续不再跳回；加载中途离开首页会取消等待，不会提前标记为已读。 (#9599) 感谢 @heggria。

## 🌍 文档

- **新增印尼语入门与贡献文档。** 补充了 README、Quickstart 与 Contributing 的印尼语翻译。 (#9704) 感谢 @kellycaiintherain。

> 📥 **下载** · Tag `open-design-v0.27.4`
>
> | 平台 | 架构 | 安装包 |
> |---|---|---|
> | macOS | Apple Silicon | [DMG](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-mac-arm64.dmg) · [SHA-256](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-mac-arm64.dmg.sha256) |
> | macOS | Intel | [DMG](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-mac-x64.dmg) · [SHA-256](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-mac-x64.dmg.sha256) |
> | Windows | x64 | [Installer](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-win-x64-setup.exe) · [SHA-256](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-win-x64-setup.exe.sha256) |

## 🙏 感谢所有参与 0.27.4 的贡献者

@heggria · @kellycaiintherain
