@echo off
setlocal EnableExtensions
chcp 65001 >nul
pushd "%~dp0"

where npm >nul 2>&1
if errorlevel 1 (
  echo Can Node.js 24 hoac 25 voi npm de chay du an.
  popd
  exit /b 1
)

if not exist ".env.local" copy ".env.example" ".env.local" >nul

node -e "require('next');require('pdf-lib');require('fflate');require('node:sqlite')" >nul 2>&1
if errorlevel 1 (
  call npm ci
  if errorlevel 1 (
    popd
    exit /b 1
  )
)

call npm run dev -- --hostname 127.0.0.1
set "APP_EXIT=%ERRORLEVEL%"
popd
exit /b %APP_EXIT%
