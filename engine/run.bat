@echo off
title WordniKer
for %%I in ("%~dp0..") do set "WN=%%~fI"
set "PY=%WN%\env\Scripts\python.exe"
if exist "%PY%" goto run
del "%~dp0installed.txt" 2>nul
echo The engine is not installed. Close this window and press Set up.
pause
exit /b 1
:run
set "HF_HOME=%WN%\models"
"%PY%" "%~dp0engine.py" || pause
