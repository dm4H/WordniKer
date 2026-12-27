@echo off
for %%I in ("%~dp0..") do set "WN=%%~fI"
set "UV=%WN%\uv\uv.exe"
set "PY=%WN%\env\Scripts\python.exe"
set "UV_PYTHON_INSTALL_DIR=%WN%\python"
set "UV_PYTHON_INSTALL_REGISTRY=0"
set "UV_PYTHON_INSTALL_BIN=0"
set "UV_URL=https://github.com/astral-sh/uv/releases/download/0.12.3/uv-x86_64-pc-windows-msvc.zip"
set "UV_SHA=b23350c79e8ad0192b8124af13a0f17e8d4e4549524785e1aef389ae5a06990e"
set "ZIP=%WN%\uv.zip"
title WordniKer setup
del "%~dp0installed.txt" 2>nul
echo Installing the WordniKer engine. This happens only once and needs an internet connection.
echo It can take several minutes. This window closes by itself when it is done.
if exist "%UV%" goto packages
curl.exe --fail --location --silent --show-error -o "%ZIP%" "%UV_URL%" || goto fail
certutil -hashfile "%ZIP%" SHA256 | findstr /i /c:"%UV_SHA%" >nul || goto fail
if not exist "%WN%\uv" mkdir "%WN%\uv"
tar -xf "%ZIP%" -C "%WN%\uv" || goto fail
del "%ZIP%"
:packages
if not exist "%PY%" "%UV%" venv --no-cache --clear "%WN%\env" --python 3.12 --managed-python || goto fail
"%UV%" pip install --no-cache --require-hashes --python "%PY%" -r "%~dp0requirements.txt" || goto fail
where nvidia-smi >nul 2>&1 && "%UV%" pip install --no-cache --require-hashes --python "%PY%" -r "%~dp0requirements-nvidia.txt"
"%PY%" -c "import faster_whisper, rapidfuzz" || goto fail
echo ok> "%~dp0installed.txt"
exit /b 0
:fail
del "%ZIP%" 2>nul
echo.
echo Setup FAILED. Check your internet connection and the messages above, then try again.
pause
exit /b 1
