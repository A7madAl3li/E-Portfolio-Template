@echo off
cd /d "%~dp0"
set PORT=5174
start "" http://localhost:5174
node editor-server.js
