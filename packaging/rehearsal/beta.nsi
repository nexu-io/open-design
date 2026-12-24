Unicode true
RequestExecutionLevel user
Name "Open Design Beta"
!define ROOT "$LOCALAPPDATA\Programs\Open Design Beta"
!ifdef GENERATE
OutFile "generate.exe"
SilentInstall silent
Section
  WriteUninstaller "$EXEDIR\Uninstall Open Design Beta.exe"
SectionEnd
Section "Uninstall"
  ; Never recursively delete a user-controlled directory or follow /D.
  StrCmp $INSTDIR "${ROOT}" +2
  Abort
  SetOutPath "$TEMP"
  !include "remove.nsh"
  Delete "$INSTDIR\Uninstall Open Design Beta.exe"
  RMDir "$INSTDIR"
SectionEnd
!else
OutFile "Open-Design-Beta-Setup.exe"
Section
  StrCpy $INSTDIR "${ROOT}"
  IfFileExists "$INSTDIR\*.*" 0 +2
  Abort
  SetOutPath "$INSTDIR"
  File /r "payload\*"
  File "Uninstall Open Design Beta.exe"
SectionEnd
!endif
