@echo off
rem Serves the web game on the local network (http 8098, https 8099). Open the printed address on a phone on the same Wi-Fi.
cd /d "%~dp0"
node serve.mjs 8098
