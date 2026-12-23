@echo off
title WordniKer
set "PY=%LOCALAPPDATA%\WordniKer\env\Scripts\python.exe"
if exist "%PY%" goto run
del "%~dp0installed.txt" 2>nul
echo The engine is not installed. Close this window and press Set up.
pause
exit /b 1
:run
"%PY%" "%~dp0engine.py" || pause
