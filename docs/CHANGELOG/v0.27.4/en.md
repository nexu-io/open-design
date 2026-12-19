---
title: "Open Design 0.27.4 — Smoother Post-Update Highlights"
description: "A focused patch on the 0.27 line that eliminates cover-image flashes in the What's New popup and adds Indonesian onboarding documentation."
---

0.27.4 is a focused polish patch on the 0.27 line. No new surface—just a cleaner first impression right after you update, plus Indonesian documentation for new users.

## 🐛 Fixed

- **Post-update highlights appear all at once.** The What's New popup now waits for its cover artwork to finish loading and decoding before appearing, so slower connections and cold caches no longer flash an empty image box above the text. If the cover fails to load or takes longer than 2.5 seconds, the popup falls back cleanly to a text-only layout without jumping later, and leaving Home mid-load cancels the wait without prematurely marking the highlights as seen. (#9599) Thanks @heggria.

## 🌍 Documentation

- **Indonesian getting-started guides.** Added Indonesian translations for the README, Quickstart, and Contributing documentation. (#9704) Thanks @kellycaiintherain.

> 📥 **Download** · Tag `open-design-v0.27.4`
>
> | Platform | Architecture | Assets |
> |---|---|---|
> | macOS | Apple Silicon | [DMG](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-mac-arm64.dmg) · [SHA-256](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-mac-arm64.dmg.sha256) |
> | macOS | Intel | [DMG](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-mac-x64.dmg) · [SHA-256](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-mac-x64.dmg.sha256) |
> | Windows | x64 | [Installer](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-win-x64-setup.exe) · [SHA-256](https://github.com/nexu-io/open-design/releases/download/open-design-v0.27.4/open-design-0.27.4-win-x64-setup.exe.sha256) |

## 🙏 Thanks to everyone who shipped 0.27.4

@heggria · @kellycaiintherain
