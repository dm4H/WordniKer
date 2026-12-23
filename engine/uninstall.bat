@echo off
set "WN=%LOCALAPPDATA%\WordniKer"
set "UV=%WN%\uv\uv.exe"
set "PY=%WN%\env\Scripts\python.exe"
set "UV_PYTHON_INSTALL_DIR=%WN%\python"
echo This removes the WordniKer engine and its libraries. Close this window to keep them.
pause
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v WordniKer /f >nul 2>&1
rmdir /s /q "%WN%"
del "%~dp0installed.txt" 2>nul
