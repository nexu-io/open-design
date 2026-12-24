"""Give the internal macOS app and its helpers their own LaunchServices identity."""
import plistlib
from pathlib import Path
import sys
import subprocess
import tempfile
from shutil import copyfile
from xml.parsers.expat import ExpatError


def install_icons(contents, fields):
    icons = Path(__file__).parent / "icons"
    resources = contents / "Resources"
    fields["CFBundleIconFile"] = "OpenDesign.icns"
    copyfile(icons / "icon.icns", resources / fields["CFBundleIconFile"])
    fields.pop("CFBundleIconName", None)
    with tempfile.TemporaryDirectory() as temp:
        car = Path(temp) / "Assets.car"
        try:
            subprocess.run([
                "xcrun", "actool", icons / "AppIcon.icon", "--compile", temp,
                "--output-format", "human-readable-text", "--notices", "--warnings", "--errors",
                "--output-partial-info-plist", Path(temp) / "Info.plist",
                "--app-icon", "AppIcon", "--include-all-app-icons",
                "--enable-on-demand-resources", "NO", "--development-region", "en",
                "--target-device", "mac", "--minimum-deployment-target", "13.0", "--platform", "macosx",
            ], check=True, timeout=30)
            if not car.stat().st_size:
                raise ValueError("empty Assets.car")
            partial = plistlib.loads((Path(temp) / "Info.plist").read_bytes())
            if not isinstance(partial, dict) or partial.get("CFBundleIconName") != "AppIcon":
                raise ValueError("actool did not declare AppIcon")
        except (OSError, subprocess.SubprocessError, ValueError, plistlib.InvalidFileException, ExpatError) as error:
            (resources / car.name).unlink(missing_ok=True)
            print(f"Layered AppIcon unavailable, using ICNS only: {error}")
            return
        copyfile(car, resources / car.name)
        fields["CFBundleIconName"] = "AppIcon"
        print("Compiled layered AppIcon and installed ICNS fallback")


name, identifier = sys.argv[3:5]
root = Path(sys.argv[1])
version = sys.argv[2].split("-")[0]
for contents in [*root.glob("Frameworks/*.app/Contents"), root]:
    info = contents / "Info.plist"
    fields = plistlib.loads(info.read_bytes())
    previous = fields.get("CFBundleExecutable", fields["CFBundleName"])
    if not previous.startswith("Electron"):
        raise ValueError("Unexpected Electron executable")
    executable = previous.replace("Electron", name, 1)
    suffix = fields["CFBundleIdentifier"].removeprefix("com.github.Electron")
    if contents != root and not suffix:
        raise ValueError("Missing helper identifier")
    fields.update(CFBundleName=executable, CFBundleDisplayName=executable,
                  CFBundleIdentifier=identifier + suffix, CFBundleExecutable=executable,
                  CFBundleVersion=version, CFBundleShortVersionString=version)
    if contents == root:
        install_icons(contents, fields)
    fields.pop("CFBundleURLTypes", None)
    fields.pop("ElectronAsarIntegrity", None)
    (contents / "MacOS" / previous).rename(contents / "MacOS" / executable)
    info.write_bytes(plistlib.dumps(fields))
    if contents != root:
        contents.parent.rename(contents.parent.with_name(executable + ".app"))
