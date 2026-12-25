@echo off
rem Runs one of the plugin's scripts on Windows, with the node on the PATH: run.cmd session-start.mjs
setlocal
set "NoDefaultCurrentDirectoryInExePath=1"
call node "%~dp0%~1"
