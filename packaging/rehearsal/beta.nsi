Unicode true
RequestExecutionLevel user
!ifndef UNSIGNED_FIXTURE
  Icon "${APP_ICON}"
  !ifdef GENERATE
    UninstallIcon "${APP_ICON}"
  !endif
!endif
Name "${DISPLAY}"
!define ROOT "$LOCALAPPDATA\Programs\${INTERNAL}"
!ifdef GENERATE
OutFile "generate.exe"
SilentInstall silent
Section
  WriteUninstaller "$EXEDIR\Uninstall ${INTERNAL}.exe"
SectionEnd
Section "Uninstall"
  StrCmp $INSTDIR "${ROOT}" +2
  Abort
  SetOutPath "$TEMP"
  !include "remove.nsh"
  Delete "$INSTDIR\Uninstall ${INTERNAL}.exe"
  RMDir "$INSTDIR"
SectionEnd
!else
; Compile the extraction code before login. windows.mjs appends length-prefixed
; files at PAYLOAD_OFFSET in this exact order, then signs the complete EXE.
OutFile "OpenDesign-Setup.exe"
Function ExtractEntry
  FileOpen $1 "$INSTDIR\$9" w
  IfErrors failed
  System::Call 'kernel32::ReadFile(p r0, *i .r3, i 4, *i .r4, p 0)i.r5'
  StrCmp $5 0 failed
  IntCmp $4 4 loop failed failed
loop:
  IntCmp $3 0 done failed +1
  StrCpy $6 65536
  IntCmp $3 $6 read +1 read
  StrCpy $6 $3
read:
  System::Call 'kernel32::ReadFile(p r0, p r2, i r6, *i .r4, p 0)i.r5'
  StrCmp $5 0 failed
  StrCmp $4 $6 +2
  Goto failed
  System::Call 'kernel32::WriteFile(p r1, p r2, i r6, *i .r4, p 0)i.r5'
  StrCmp $5 0 failed
  StrCmp $4 $6 +2
  Goto failed
  IntOp $3 $3 - $6
  Goto loop
failed:
  SetErrorLevel 1
  Abort
done:
  FileClose $1
FunctionEnd
Section
  StrCpy $INSTDIR "${ROOT}"
  IfFileExists "$INSTDIR\*.*" 0 +2
  Abort
  SetOutPath "$INSTDIR"
  FileOpen $0 "$EXEPATH" r
  FileSeek $0 ${PAYLOAD_OFFSET} SET
  System::Alloc 65536
  Pop $2
  !include "install.nsh"
  System::Free $2
  FileClose $0
SectionEnd
!endif
