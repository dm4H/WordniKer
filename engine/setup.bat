@echo off
set "WN=%LOCALAPPDATA%\WordniKer"
set "UV=%WN%\uv\uv.exe"
set "PY=%WN%\env\Scripts\python.exe"
set "UV_PYTHON_INSTALL_DIR=%WN%\python"
title WordniKer setup
del "%~dp0installed.txt" 2>nul
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v WordniKer /f >nul 2>&1
echo Installing the WordniKer engine. This happens only once and needs an internet connection.
echo It can take several minutes. This window closes by itself when it is done.
if not exist "%UV%" powershell -NoProfile -ExecutionPolicy Bypass -Command "$env:UV_UNMANAGED_INSTALL = $env:WN + '\uv'; irm https://astral.sh/uv/0.12.3/install.ps1 | iex"
if not exist "%UV%" goto fail
if not exist "%PY%" "%UV%" venv "%WN%\env" --python 3.12 --managed-python || goto fail
"%UV%" pip install --python "%PY%" faster-whisper "av<16" rapidfuzz numpy scipy noisereduce || goto fail
where nvidia-smi >nul 2>&1 && "%UV%" pip install --python "%PY%" nvidia-cublas-cu12 nvidia-cuda-runtime-cu12 nvidia-cudnn-cu12
"%PY%" -c "import faster_whisper, rapidfuzz" || goto fail
echo ok> "%~dp0installed.txt"
exit /b 0
:fail
echo.
echo Setup FAILED. Check your internet connection and the messages above, then try again.
pause
exit /b 1
