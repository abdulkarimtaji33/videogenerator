@echo off
REM Opens the Flow worker's own Chrome profile as a NORMAL Chrome window (no automation), so sites such as claude.ai accept you
REM (the "verify you are human" check fails inside the automation window). Use it to sign in to the Claude extension.
REM IMPORTANT: close the automation window first, and close THIS window when you are done: a profile can only be open once, and
REM the worker cannot start while this window is open.
set "PROFILE=%~dp0..\backend\storage\browser-profile\google-flow"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"
start "" "%CHROME%" --user-data-dir="%PROFILE%" --no-first-run https://claude.ai/
