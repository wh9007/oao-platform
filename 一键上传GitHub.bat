@echo off
chcp 65001 >nul
cd /d "%~dp0"
title OAO Upload GitHub
rem 一键上传（交互选择：更新线上 / 仅归档 / 归档并上线）
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0cloudflare\ensure-ps1-bom.ps1" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\upload-github.ps1"
exit /b %ERRORLEVEL%
