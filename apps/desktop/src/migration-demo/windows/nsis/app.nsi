; Minimal unsigned Windows app fixture. No real data, cloud, updater, or URL log.
Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "OD Windows in-place PoC"
OutFile "${OUTPUT}"
Section
  IfFileExists "$EXEDIR\..\fixture.json" 0 failed
  FileOpen $0 "$EXEDIR\..\last-launch.txt" w
  IfErrors failed
  FileWriteUTF16LE /BOM $0 "${VERSION}|$EXEPATH"
  FileClose $0
  IfErrors failed
  SetErrorLevel 0
  Goto done
failed:
  SetErrorLevel 1
done:
SectionEnd
