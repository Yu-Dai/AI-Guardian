@echo off
rem Double-click to pack this repo into a skill: dist\ai-guardian.zip (for upload) and dist\ai-guardian\.
rem Same as "npm run pack". This file is not part of the packed skill.
rem This file is ASCII-only on purpose: cmd.exe reads batch files in the system code page.
setlocal
cd /d "%~dp0"
node tools\pack-skill.js
echo.
pause
