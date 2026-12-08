@echo off
cd /d "%~dp0"
echo Starting Bio Glow... keep this window open.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
pause
