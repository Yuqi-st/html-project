@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "requirements.txt" goto incomplete
if not exist "backend\launcher.py" goto incomplete
if not exist ".venv\Scripts\python.exe" (
    echo Creating the Python 3.12 environment...
    py -3.12 -m venv .venv || goto failed
)
echo Checking backend dependencies. The first run may take a few minutes.
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt || goto failed
if not exist "dist\index.html" (
    call npm ci --no-audit --no-fund || goto failed
    call npm run build || goto failed
)
echo Starting Lab Assistant...
".venv\Scripts\python.exe" -m backend.launcher
if errorlevel 1 goto failed
popd
exit /b 0
:incomplete
echo Project files are missing in this folder:
echo "%CD%"
echo Use Extract All on the ZIP, then run start.cmd from the extracted folder.
echo The folder must also contain requirements.txt and the backend folder.
pause
popd
exit /b 1
:failed
echo Startup failed. Check the error above and the README.
pause
popd
exit /b 1
