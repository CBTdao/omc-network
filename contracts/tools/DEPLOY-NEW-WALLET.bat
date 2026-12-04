@echo off
rem ---------------------------------------------------------------------------
rem  Use this when the old deployer key has been shown to anyone or pasted
rem  anywhere. It generates a brand-new single-use deployer on this machine:
rem  nobody handles the key, nobody sends it to a chat, and it starts at nonce 0.
rem  You only fund the printed address with a little BNB for gas.
rem
rem  Keep this window open until it says Done.
rem ---------------------------------------------------------------------------
chcp 65001 >nul
title OMC staking deployment - new wallet

cd /d "%~dp0..\.." || goto :fail

set "NODE=node"
where node >nul 2>nul
if not errorlevel 1 goto :haveNode
for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do (
  if exist "%%D\node.exe" set "NODE=%%D\node.exe"
)
:haveNode

if not exist "%~dp0deploy-staking-gui.mjs" goto :fail

"%NODE%" "%~dp0deploy-staking-gui.mjs" --fresh
set "RC=%ERRORLEVEL%"

echo.
if not "%RC%"=="0" echo The run ended with code %RC%. Read the messages above.
pause
exit /b %RC%

:fail
echo.
echo Could not find the project files next to this script.
echo Make sure the whole omc-network folder was copied, then try again.
pause
exit /b 1
