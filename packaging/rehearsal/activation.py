"""Declare the single beta activation URL before signing the main bundle."""
import json
import plistlib
import re
import sys
from pathlib import Path


def declare(contents):
    app = contents / "Resources/app"
    package = json.loads((app / "package.json").read_bytes())
    if not re.fullmatch(r"1\.0\.0-beta\.(?:[3-9]|[1-9][0-9]+)", package["version"]):
        return
    manifest = json.loads((app / "distributions/opendesign.json").read_bytes())
    path = contents / "Info.plist"
    info = plistlib.loads(path.read_bytes())
    if (package["name"] != "opendesign-next-test"
            or info["CFBundleIdentifier"] != "io.open-design.desktop.next.test"
            or manifest["protocols"] != ["opendesign-next"]
            or "CFBundleURLTypes" in info):
        raise ValueError("Unexpected activation identity")
    info["CFBundleURLTypes"] = [{
        "CFBundleURLName": info["CFBundleIdentifier"],
        "CFBundleURLSchemes": manifest["protocols"],
        "CFBundleTypeRole": "Viewer",
    }]
    path.write_bytes(plistlib.dumps(info))


if __name__ == "__main__":
    declare(Path(sys.argv[1]))
