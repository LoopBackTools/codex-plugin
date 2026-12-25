@echo off
rem guard.sh for Windows, which has no sh: runs guard.mjs, and refuses where that can't run or fails, as on a
rem PATH without node. Here nothing else reads the settings, so that is in every project.
setlocal
set "NoDefaultCurrentDirectoryInExePath=1"
call node "%~dp0guard.mjs" 2>nul && exit /b 0

set "why=Loopback isn't asked on this computer: its plugin has to check whose server it would ask, and that needs node. Install Node.js from https://nodejs.org, then start Codex anew. To go on without Loopback, turn its plugin off, and Codex asks you here."

if "%~1"=="PreToolUse" echo {"systemMessage":"%why%","hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%why%"}}
if "%~1"=="PermissionRequest" echo {"systemMessage":"%why%","hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"%why%"}}}
if "%~1"=="Stop" echo {"continue":false}
exit /b 0
