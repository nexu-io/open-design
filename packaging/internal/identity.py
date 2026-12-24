"""Give the internal macOS app and its helpers their own LaunchServices identity."""
import plistlib
from pathlib import Path
import sys

name = "Open Design Internal"
identifier = "io.open-design.desktop.internal"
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
        fields["CFBundleURLTypes"] = [dict(CFBundleURLName=identifier, CFBundleURLSchemes=["od"],
                                           CFBundleTypeRole="Viewer", LSHandlerRank="Alternate")]
    fields.pop("ElectronAsarIntegrity", None)
    (contents / "MacOS" / previous).rename(contents / "MacOS" / executable)
    info.write_bytes(plistlib.dumps(fields))
    if contents != root:
        contents.parent.rename(contents.parent.with_name(executable + ".app"))
