@echo off
powershell.exe -NoProfile -File "%~dp0Install.ps1"
set "result=%errorlevel%"
if not defined CI pause
exit /b %result%
