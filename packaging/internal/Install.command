#!/bin/bash
set -eu
echo 'Open Design · internal test · 内部测试 · ad-hoc 签名，没有开发者证书、没有公证'
for old in '/Applications/Open Design.app' "${HOME:?}/Applications/Open Design.app"; do
  if [[ -e "$old" || -L "$old" ]]; then
    echo '检测到已有 Open Design（可能为 0.27.x）。已停止安装，请保留旧版和数据，改用干净测试机。' >&2
    exit 27
  fi
done
cd "$(dirname "$0")"
mkdir -p "$HOME/Applications"
destination="$HOME/Applications/Open Design Internal.app"
# Exclusive creation also rejects dangling links and concurrent installs.
mkdir "$destination"
ditto 'payload/Open Design Internal.app' "$destination"
echo "已安装到 $destination"
