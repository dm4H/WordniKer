@echo off
title WordniKer uninstall
echo This removes everything WordniKer created: engine, libraries, models, settings, blacklist and logs.
echo Close Premiere Pro first. To cancel, close this window now.
pause
cd /d "%TEMP%"
rem The block is read as a whole before it runs, so this file can delete itself.
(
  rmdir /s /q "%LOCALAPPDATA%\WordniKer" 2>nul
  if exist "%LOCALAPPDATA%\WordniKer" echo Some files are still in use. Close Premiere Pro and delete the folder "%LOCALAPPDATA%\WordniKer"
  echo Done. You can now remove the plugin from Creative Cloud.
  pause
  exit /b
)
