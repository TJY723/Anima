@echo off
setlocal
cd /d "%~dp0"
rem Local-only preview. Never open the default Anima data directory from this entry point.
set "ANIMA_ALLOW_REMOTE=0"
set "ANIMA_SCAN_DRIVES=0"
call "%~dp0start.bat" --preview --host 127.0.0.1 --port 18731 --data-dir "%~dp0data\qa-relationships"
