; Extraction-only installer. Never writes registry, shortcuts, or starts apps.
Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "OD Windows in-place stage PoC"
OutFile "${OUTPUT}"
InstallDir "$TEMP\od-inplace-win-invalid"
Section
  IfFileExists "$INSTDIR\.stage-marker" 0 failed
  IfFileExists "$INSTDIR\..\fixture.json" 0 failed
  SetOutPath "$INSTDIR"
  ClearErrors
  File "/oname=${APPNAME}" "${APPFILE}"
  IfErrors failed
  File "/oname=${UNINSTALLNAME}" "${UNINSTALLFILE}"
  IfErrors failed
  Delete "$INSTDIR\.stage-marker"
  IfErrors failed
  SetErrorLevel 0
  Goto done
failed:
  SetErrorLevel 1
done:
SectionEnd
