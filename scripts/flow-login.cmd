@echo off
REM One-time Google sign-in for the Google Flow worker. A Chrome window opens on Flow: sign in with the Google account that has
REM Google AI Plus (you type the password and approve any screen yourself). The window closes by itself once you are in.
cd /d "%~dp0..\backend"
node scripts\flow-login.js
pause
