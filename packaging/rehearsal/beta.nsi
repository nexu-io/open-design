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

; Both operations run the copy embedded in this executable, never installed scripts.
!macro RunSetup action
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "identity.json"
  File "registration.ps1"
  File "transaction.ps1"
  File "link.cs"
  File "setup-files.ps1"
  nsExec::ExecToStack '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "$PLUGINSDIR\setup-files.ps1" ${action} "$EXEPATH"'
  Pop $0
  Pop $1
  StrCmp $0 0 done
  StrCmp $0 10 0 +3
  MessageBox MB_ICONINFORMATION "Modified files were preserved in the application folder." /SD IDOK
  Goto done
  !ifdef UNSIGNED_FIXTURE
    FileOpen $2 "$TEMP\od-nsis-fixture.log" w
    FileWriteUTF16LE $2 "$0 $1"
    FileClose $2
  !endif
  SetErrorLevel 1
  StrCmp $0 23 0 +2
  SetErrorLevel 23
  MessageBox MB_ICONSTOP "OpenDesign Beta ${action} failed ($0). $1 Close the app and retry. Check for existing files or shortcuts." /SD IDOK
  Abort
done:
!macroend

!ifdef GENERATE
OutFile "generate.exe"
SilentInstall silent
Section
  WriteUninstaller "$EXEDIR\Uninstall ${INTERNAL}.exe"
SectionEnd
Section "Uninstall"
  StrCmp $INSTDIR "${ROOT}" +2
  Abort
  !insertmacro RunSetup uninstall
SectionEnd
!else
OutFile "OpenDesign-Setup.exe"
Section
  StrCpy $INSTDIR "${ROOT}"
  !insertmacro RunSetup install
SectionEnd
!endif
