@echo off
setlocal
set "PSModulePath="
set "OD_INSTALL_SCRIPT=%~dp0Install.ps1"
rem Invoke the file normally so Group Policy still applies. Keep the path out of PowerShell source.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { & $env:OD_INSTALL_SCRIPT; exit $LASTEXITCODE } catch [System.Management.Automation.PSSecurityException] { exit 28 }"
set "result=%errorlevel%"
if not "%result%"=="28" goto finish
echo PowerShell blocked Install.ps1. Check Group Policy (MachinePolicy/UserPolicy) and contact your administrator. Exit code 28.
set "previousCP="
for /f "tokens=2 delims=:" %%C in ('chcp') do set "previousCP=%%C"
if defined previousCP chcp 65001 >nul
echo PowerShell 阻止了安装脚本。请联系管理员检查组策略。退出码 28。
if defined previousCP chcp %previousCP% >nul
:finish
if not defined CI pause
exit /b %result%
