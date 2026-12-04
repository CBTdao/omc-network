@echo off
rem ---------------------------------------------------------------------------
rem  Double-click this file to deploy OMCStaking to BNB Smart Chain mainnet.
rem  It reads the key without echoing it, saves it once, rehearses, then asks
rem  you to type DEPLOY before anything is sent.
rem
rem  Keep the console window open until it says Done. Closing it mid-run does
rem  not cancel a transaction that was already broadcast.
rem ---------------------------------------------------------------------------
chcp 65001 >nul
title OMC staking deployment

cd /d "%~dp0..\.." || goto :fail

rem Prefer node on PATH; otherwise fall back to the one bundled with WorkBuddy.
set "NODE=node"
where node >nul 2>nul
if not errorlevel 1 goto :haveNode
for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do (
  if exist "%%D\node.exe" set "NODE=%%D\node.exe"
)
:haveNode

if not exist "%~dp0deploy-staking-gui.mjs" goto :fail

"%NODE%" "%~dp0deploy-staking-gui.mjs"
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
