@echo off
rem Builds the Android app (debug) into apk\puckflare-debug.apk.
rem Copy that file to the phone and open it to install, or run: adb -s <serial> install -r apk\puckflare-debug.apk
cd /d "%~dp0"
set "JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.21.9-hotspot"
call npx cap sync android || goto :fail
pushd android
call .\gradlew.bat assembleDebug --no-daemon -q || (popd & goto :fail)
popd
if not exist apk mkdir apk
copy /y android\app\build\outputs\apk\debug\app-debug.apk apk\puckflare-debug.apk >nul
echo.
echo   Done: apk\puckflare-debug.apk
exit /b 0
:fail
echo   The build failed: see the messages above.
exit /b 1
