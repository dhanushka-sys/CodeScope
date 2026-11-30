@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy-lightsail.ps1" %*
exit /b %ERRORLEVEL%
