@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title JiuRecall 久忆

rem ---- find uv (https://docs.astral.sh/uv/) ----
set "UV=uv"
where uv >nul 2>nul
if errorlevel 1 (
  if exist "%USERPROFILE%\.local\bin\uv.exe" (
    set "UV=%USERPROFILE%\.local\bin\uv.exe"
  ) else (
    echo 没有找到 uv。请先安装 uv：https://docs.astral.sh/uv/getting-started/installation/
    echo 安装后重新双击 start.bat。
    pause
    exit /b 1
  )
)

rem ---- build the WebUI once if it is missing and Node.js is available ----
if not exist "src\jiurecall\server\webui\index.html" (
  where npm >nul 2>nul
  if errorlevel 1 (
    echo WebUI 尚未构建，且没有找到 Node.js。服务仍会启动，但只有 API 可用。
  ) else (
    echo 首次启动：正在构建 WebUI……
    pushd webui
    call npm install --no-audit --no-fund
    call npm run build
    popd
  )
)

set "OPEN=--open"
if "%JIURECALL_NO_BROWSER%"=="1" set "OPEN="
echo 正在启动 JiuRecall……（关闭此窗口即停止服务）
"%UV%" run --extra server jiurecall serve %OPEN% %*
if errorlevel 1 pause
