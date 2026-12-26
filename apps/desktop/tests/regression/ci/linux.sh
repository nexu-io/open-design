#!/usr/bin/env bash
# Invoked inside a disposable Xvfb session. Border offsets change restored window coordinates.
set -euo pipefail
config=$(mktemp -d)
mkdir -p "$config/themes/Regression/openbox-3"
sed 's/^border.width:.*/border.width: 0/' /usr/share/themes/Clearlooks/openbox-3/themerc > "$config/themes/Regression/openbox-3/themerc"
cat > "$config/rc.xml" <<'XML'
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <theme><name>Regression</name></theme>
  <applications><application class="*"><decor>no</decor></application></applications>
</openbox_config>
XML
XDG_DATA_HOME="$config" openbox --config-file "$config/rc.xml" &
wm=$!
trap 'kill "$wm" 2>/dev/null || true; rm -rf "$config"' EXIT
export OD_PAIRS_ISOLATED_LINUX=1
node "$@"
