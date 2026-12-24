#!/bin/bash
set -eu
echo 'Open Design · Beta · 测试版、未签名（仅 ad-hoc 签名，没有开发者证书、没有公证）'
cd "$(dirname "$0")"
destination="${HOME:?}/Applications/Open Design Beta.app"
echo '旧版可继续使用。安装或升级测试版请输入 INSTALL。'
read -r answer && [[ "$answer" == INSTALL ]] || exit 27
verify() {
  [[ -d "$1" && ! -L "$1" ]] || return 1
  local contents="$1/Contents"
  local binary="$contents/MacOS/Open Design Beta" file
  [[ -f "$binary" && -x "$binary" ]] || return 1
  local suffix name bundle executable
  for suffix in '' ' (GPU)' ' (Plugin)' ' (Renderer)'; do
    name="Open Design Beta Helper$suffix"
    bundle="$contents/Frameworks/$name.app/Contents"
    executable=$(plutil -extract CFBundleExecutable raw -o - "$bundle/Info.plist") || return 1
    [[ "$executable" == "$name" ]] || return 1
    [[ -f "$bundle/MacOS/$executable" && -x "$bundle/MacOS/$executable" ]] || return 1
  done
  [[ "$(plutil -extract CFBundleIdentifier raw -o - "$contents/Info.plist")" == io.open-design.desktop.beta ]] || return 1
  for file in internal.mjs package.json dist/electron.js distributions/opendesign.json; do
    [[ -f "$contents/Resources/app/$file" && -s "$contents/Resources/app/$file" ]] || return 1
  done
  codesign --verify --deep --strict "$1" || return 1
}
source_app='payload/Open Design Beta.app'
verify "$source_app" || exit 1
mkdir -p "$HOME/Applications"
move_exclusive() {
  osascript -l JavaScript - "$1" "$2" <<'JXA'
ObjC.import('Foundation');
function run(args) {
  if (!$.NSFileManager.defaultManager.moveItemAtPathToPathError(args[0], args[1], null))
    throw Error('Installation destination unavailable');
}
JXA
}
check_destination() {
  [[ -e "$destination" || -L "$destination" ]] || return 0
  local processes
  processes=$(ps -axww -o comm=) || exit 1
  if [[ "$processes" == *"Open Design Beta.app/Contents/"* ]]; then
    echo '请先退出 Open Design Beta，再重新安装。' >&2
    exit 1
  fi
  verify "$destination" || { echo '无法确认测试版身份，已停止安装。' >&2; exit 1; }
}
check_destination
stage=$(mktemp -d "$HOME/Applications/.od-install.XXXXXXXX")
copy="$stage/Open Design Beta.app"
previous="$stage/previous.app"
cleanup() {
  if [[ -e "$previous" && "$installed" == no ]]; then
    move_exclusive "$previous" "$destination" || { echo "请从 $previous 恢复测试版。" >&2; return 1; }
  fi
  rm -rf "$stage"
}
installed=no
trap cleanup EXIT
ditto "$source_app" "$copy"
verify "$copy" || exit 1
check_destination
if [[ -e "$destination" ]]; then
  move_exclusive "$destination" "$previous"
  verify "$previous" || exit 1
fi
move_exclusive "$copy" "$destination"
installed=yes
echo "已安装到 $destination"
