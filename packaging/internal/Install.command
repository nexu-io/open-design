#!/bin/bash
set -eu
echo 'Open Design · internal test · 内部测试、未签名（仅 ad-hoc 签名，没有开发者证书、没有公证）'
cd "$(dirname "$0")"
destination="${HOME:?}/Applications/Open Design Internal.app"
[[ ! -e "$destination" && ! -L "$destination" ]] || { echo '内部测试版已存在，安装已停止。'; exit 1; }
block() {
  echo '发现 Open Design 旧版或冲突（可能为 0.27.x）。请保留应用和数据，改用干净测试机。' >&2
  exit 27
}
check_bundle() {
  local plist="$1/Contents/Info.plist" id
  [[ -f "$plist" ]] || return 0
  id=$(plutil -extract CFBundleIdentifier raw -o - "$plist" 2>/dev/null) || return 0
  if [[ "$id" == io.open-design.desktop ]]; then block; fi
}
for old in '/Applications/Open Design.app' "$HOME/Applications/Open Design.app"; do
  if [[ -e "$old" || -L "$old" ]]; then block; fi
done
# Spotlight covers indexed volumes. Also inspect common unindexed locations
# and live executables without opening the legacy data or profile directory.
for old in /Applications/*.app "$HOME"/*.app "$HOME"/*/*.app; do check_bundle "$old"; done
while IFS= read -r old; do check_bundle "$old"; done < <(mdfind "kMDItemCFBundleIdentifier == 'io.open-design.desktop'")
while IFS= read -r exe; do
  case "$exe" in *.app/Contents/MacOS/*) check_bundle "${exe%/Contents/MacOS/*}" ;; esac
done < <(ps -ax -o comm=)
registered=$(osascript -l JavaScript -e 'ObjC.import("AppKit"); var url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier("io.open-design.desktop"); url.isNil() ? "" : ObjC.unwrap(url.path)')
if [[ -n "$registered" ]]; then check_bundle "$registered"; fi
echo '若旧版曾移动或改名、放在外置盘，请停止安装。确认没有旧版请输入 INSTALL。'
read -r answer && [[ "$answer" == INSTALL ]] || exit 27
verify() {
  local contents="$1/Contents"
  local binary="$contents/MacOS/Open Design Internal" file
  [[ -f "$binary" && -x "$binary" ]] || return 1
  local suffix name bundle executable
  for suffix in '' ' (GPU)' ' (Plugin)' ' (Renderer)'; do
    name="Open Design Internal Helper$suffix"
    bundle="$contents/Frameworks/$name.app/Contents"
    executable=$(plutil -extract CFBundleExecutable raw -o - "$bundle/Info.plist") || return 1
    [[ "$executable" == "$name" ]] || return 1
    [[ -f "$bundle/MacOS/$executable" && -x "$bundle/MacOS/$executable" ]] || return 1
  done
  [[ "$(plutil -extract CFBundleIdentifier raw -o - "$contents/Info.plist")" == io.open-design.desktop.internal ]] || return 1
  for file in internal.mjs package.json dist/electron.js distributions/opendesign.json; do
    [[ -f "$contents/Resources/app/$file" && -s "$contents/Resources/app/$file" ]] || return 1
  done
  codesign --verify --deep --strict "$1" || return 1
}
source_app='payload/Open Design Internal.app'
verify "$source_app" || exit 1
mkdir -p "$HOME/Applications"
stage=$(mktemp -d "$HOME/Applications/.od-install.XXXXXXXX")
copy="$stage/Open Design Internal.app"
ditto "$source_app" "$copy"
verify "$copy" || exit 1
# Foundation refuses an existing destination even after a concurrent install.
osascript -l JavaScript - "$copy" "$destination" <<'JXA'
ObjC.import('Foundation');
function run(args) {
  if (!$.NSFileManager.defaultManager.moveItemAtPathToPathError(args[0], args[1], null))
    throw Error('Installation destination unavailable');
}
JXA
echo "已安装到 $destination"
