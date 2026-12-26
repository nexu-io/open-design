Unicode true
!include "WinMessages.nsh"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\English.nlf"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\SimpChinese.nlf"
RequestExecutionLevel user
!ifndef UNSIGNED_FIXTURE
  Icon "${APP_ICON}"
  !ifdef GENERATE
    UninstallIcon "${APP_ICON}"
  !endif
!endif
Name "${DISPLAY}"
!define ROOT "$LOCALAPPDATA\Programs\${INTERNAL}"

LangString Policy ${LANG_ENGLISH} "This computer's management policy prevents Setup from running. Contact your administrator."
LangString Policy ${LANG_SIMPCHINESE} "这台电脑的管理策略不允许安装程序运行，请联系管理员。"
LangString LongTemp ${LANG_ENGLISH} "The temporary path is too long. Set TMP and TEMP to a shorter private folder and retry."
LangString LongTemp ${LANG_SIMPCHINESE} "临时目录路径过长。请将 TMP 和 TEMP 设为较短的个人专用目录后重试。"
!ifdef GENERATE
LangString RemovePrompt ${LANG_ENGLISH} "Uninstall OpenDesign? This removes the app and keeps your local projects and settings in:$\r$\n$APPDATA\${INTERNAL}"
LangString RemovePrompt ${LANG_SIMPCHINESE} "要卸载 OpenDesign 吗？将删除程序，保留本机的项目和设置，位置如下：$\r$\n$APPDATA\${INTERNAL}"
LangString Kept ${LANG_ENGLISH} "Modified files were preserved in the application folder."
LangString Kept ${LANG_SIMPCHINESE} "已修改的文件保留在程序目录中。"
LangString RemoveFailed ${LANG_ENGLISH} "OpenDesign could not be uninstalled. Quit OpenDesign and retry."
LangString RemoveFailed ${LANG_SIMPCHINESE} "未能卸载 OpenDesign。请退出 OpenDesign 后重试。"
LangString Busy ${LANG_ENGLISH} "Windows could not remove some files. Close OpenDesign, wait a few seconds and try again."
LangString Busy ${LANG_SIMPCHINESE} "Windows 暂时无法移除部分文件。请关闭 OpenDesign，稍后再试。"
Function un.onInit
  IfSilent confirmed
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(RemovePrompt)" IDYES confirmed
  Abort
confirmed:
FunctionEnd
!else
LangString NotInstalled ${LANG_ENGLISH} "OpenDesign was not installed"
LangString NotInstalled ${LANG_SIMPCHINESE} "未能安装 OpenDesign"
LangString AlreadyInstalled ${LANG_ENGLISH} "This version of OpenDesign is already installed. Open it now?"
LangString AlreadyInstalled ${LANG_SIMPCHINESE} "这个版本的 OpenDesign 已经装好了。现在打开吗？"
LangString NewerInstalled ${LANG_ENGLISH} "A newer version of OpenDesign is installed. You cannot install an older version."
LangString NewerInstalled ${LANG_SIMPCHINESE} "已安装更高版本的 OpenDesign，无法安装旧版本。"
LangString Running ${LANG_ENGLISH} "OpenDesign is running. Quit OpenDesign and try again."
LangString Running ${LANG_SIMPCHINESE} "OpenDesign 正在运行。请先退出 OpenDesign，再重试。"
LangString Failed ${LANG_ENGLISH} "Setup could not verify or install OpenDesign. Check the application folder and shortcuts, then retry."
LangString Failed ${LANG_SIMPCHINESE} "无法验证或安装 OpenDesign。请检查程序目录和快捷方式后重试。"

LangString Preserved ${LANG_ENGLISH} "OpenDesign was installed. Your previous folder was saved under $LOCALAPPDATA\Programs as ${INTERNAL} - Saved files followed by a unique ID."
LangString Preserved ${LANG_SIMPCHINESE} "OpenDesign 已安装。原文件夹已保留在 $LOCALAPPDATA\Programs 下，名称以 ${INTERNAL} - Saved files 开头。"
LangString Conflict ${LANG_ENGLISH} "Setup found files it cannot verify. Move the OpenDesign Next Test folder under Programs to a safe location and retry."
LangString Conflict ${LANG_SIMPCHINESE} "安装目录中有无法确认归属的文件。请将 Programs 下的 OpenDesign Next Test 文件夹移至安全位置后重试。"

LangString SourceBusy ${LANG_ENGLISH} "The installer file is in use. Wait for scanning to finish and retry."
LangString SourceBusy ${LANG_SIMPCHINESE} "安装文件正被占用，请等扫描结束后重试。"
LangString LongTarget ${LANG_ENGLISH} "The installation path is too long. Use a Windows profile with a shorter path and retry."
LangString LongTarget ${LANG_SIMPCHINESE} "安装目标路径过长。请使用个人目录路径较短的 Windows 账户重试。"
LangString Restored ${LANG_ENGLISH} "The upgrade was interrupted. The previous version was restored. Retry setup to upgrade."
LangString Restored ${LANG_SIMPCHINESE} "升级中断，已恢复之前的版本。请重新运行安装程序进行升级。"
LangString MissingFolder ${LANG_ENGLISH} "Installed. Some shortcut folders were unavailable."
LangString MissingFolder ${LANG_SIMPCHINESE} "已安装。部分快捷方式因目录不可用而跳过。"
Var Completion
CompletedText "$Completion"
Var Failure
Page instfiles
!endif

; Both operations run the copy embedded in this executable, never installed scripts.
!macro RunSetup action
  ; Check the original value before extracting plugins or starting PowerShell.
  ReadEnvStr $0 TMP
  StrCmp $0 "" 0 +2
  ReadEnvStr $0 TEMP
  StrLen $0 $0
  IntCmp $0 260 tooLong tempOK tooLong
tooLong:
  StrCpy $0 206
  StrCpy $5 "$(LongTemp)"
  StrCpy $4 "temporary-directory"
  Goto bootstrapFailed
tempOK:
  ; Inspect the inherited policy before setting the usual process default.
  ; This probe runs before extracting the payload or any setup scripts.
  nsExec::ExecToStack `"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$ErrorActionPreference = 'Stop'; if ($$ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { exit 1260 }; $$env:PSModulePath = $$PSHOME + '\Modules'; foreach ($$p in (Get-ExecutionPolicy -List).ExecutionPolicy) { if ($$p -eq 'Undefined') { continue }; if ($$p -in 'AllSigned','Restricted') { exit 1260 }; break }; exit 0"`
  Pop $0
  Pop $1
  StrCmp $0 0 extract
policyBlocked:
  StrCpy $0 1260
  StrCpy $5 "$(Policy)"
  StrCpy $4 "policy"
bootstrapFailed:
  SetErrorLevel $0
  ClearErrors
  GetTempFileName $2 "$LOCALAPPDATA"
  IfErrors notify
  FileOpen $3 "$2" w
  FileWriteUTF16LE /BOM $3 "Setup stage $4 failed Win32=$0. $5"
  FileClose $3
  Rename "$2" "$2.OpenDesign-Setup.log"
notify:
  MessageBox MB_ICONSTOP "$5" /SD IDOK
  Quit
extract:
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "identity.json"
  File "registration.ps1"
  File "transaction.ps1"
  File "link.dll"
  File "setup-files.ps1"
  nsExec::ExecToStack '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "$PLUGINSDIR\setup-files.ps1" ${action} "$EXEPATH"'
  Pop $0
  Pop $1
  StrCmp $0 error policyBlocked
  StrCmp $0 1260 policyBlocked
  !ifndef GENERATE
    StrCpy $Completion "$(^Completed)"
    StrCmp $1 "MissingShortcutFolder" 0 +2
    StrCpy $Completion "$(MissingFolder)"
  !endif
  StrCmp $0 0 done
  !ifdef GENERATE
    StrCmp $0 10 0 failed
    MessageBox MB_ICONINFORMATION "$(Kept)" /SD IDOK
    Goto done
  !else
    StrCmp $0 14 0 +3
    MessageBox MB_ICONINFORMATION "$(Preserved)" /SD IDOK
    Goto done
    StrCmp $0 11 0 failed
    MessageBox MB_YESNO|MB_ICONINFORMATION "$(AlreadyInstalled)" /SD IDNO IDNO done
    Exec '"${ROOT}\${INTERNAL}.exe"'
    Goto done
  !endif
failed:
  !ifdef UNSIGNED_FIXTURE
    FileOpen $2 "$TEMP\od-nsis-fixture.log" w
    FileWriteUTF16LE $2 "$0 $1"
    FileClose $2
  !endif
  SetErrorLevel 1
  StrCmp $0 23 0 +2
  SetErrorLevel 23
  !ifdef GENERATE
    StrCmp $0 16 0 +3
    MessageBox MB_ICONSTOP "$(Busy)" /SD IDOK
    Quit
    MessageBox MB_ICONSTOP "$(RemoveFailed)" /SD IDOK
    Quit
  !else
    StrCpy $Failure "$(Failed)"
    StrCmp $0 15 0 +3
    SetErrorLevel 15
    StrCpy $Failure "$(Conflict)"
    StrCmp $0 32 0 +3
    SetErrorLevel 32
    StrCpy $Failure "$(SourceBusy)"
    StrCmp $0 206 0 +3
    SetErrorLevel 206
    StrCpy $Failure "$(LongTarget)"
    StrCmp $0 17 0 +2
    StrCpy $Failure "$(Restored)"
    StrCmp $0 12 0 +2
    StrCpy $Failure "$(NewerInstalled)"
    StrCmp $0 13 0 +2
    StrCpy $Failure "$(Running)"
    ; Stop in the install section. Returning to instfiles would show Completed.
    IfSilent +3
    SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:$(NotInstalled)"
    MessageBox MB_ICONSTOP|MB_OK "$(NotInstalled)$\r$\n$\r$\n$Failure" /SD IDOK
    Quit
  !endif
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
