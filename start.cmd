@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist ".venv\Scripts\python.exe" (
    py -3.12 -m venv .venv || goto failed
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt || goto failed
if not exist "dist\index.html" (
    call npm ci --no-audit --no-fund || goto failed
    call npm run build || goto failed
)
if not defined LAB_PORT set "LAB_PORT=8000"
echo Lab Assistant: http://127.0.0.1:%LAB_PORT%
".venv\Scripts\python.exe" -m uvicorn backend.main:app --host 127.0.0.1 --port "%LAB_PORT%"
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Startup failed. Check the error above and the README.
pause
popd
exit /b 1
