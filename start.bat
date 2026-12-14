@echo off
setlocal EnableExtensions
chcp 65001 >nul
title CashFlow Guard AI - Khoi dong he thong

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

echo ============================================================
echo   CashFlow Guard AI - Khoi dong Backend (8000) ^& Frontend (3000)
echo ============================================================
echo Thu muc du an: %APP_DIR%
echo.

:: 1. Kiem tra Python
where python >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay Python trong PATH. Hay cai Python 3.11+ va thu lai.
    pause
    exit /b 1
)

:: 2. Kiem tra Node.js / npm
where npm >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay npm trong PATH. Hay cai Node.js 20.9+ va thu lai.
    pause
    exit /b 1
)

:: 3. Chon moi truong Python cho Backend
set "PY_EXE=python"
if exist "%APP_DIR%\.venv\Scripts\python.exe" (
    set "PY_EXE=%APP_DIR%\.venv\Scripts\python.exe"
)

"%PY_EXE%" -c "import fastapi, uvicorn" >nul 2>&1
if errorlevel 1 (
    if exist "%APP_DIR%\..\work\ai02_deps\fastapi" (
        for %%I in ("%APP_DIR%\..\work\ai02_deps") do (
            echo [INFO] Dung thu vien Python co san tai: %%~fI
            if defined PYTHONPATH (
                set "PYTHONPATH=%%~fI;%PYTHONPATH%"
            ) else (
                set "PYTHONPATH=%%~fI"
            )
        )
    )
)

"%PY_EXE%" -c "import fastapi, uvicorn" >nul 2>&1
if errorlevel 1 (
    echo [INFO] Chua co fastapi/uvicorn. Dang tao .venv va cai backend\requirements.txt...
    python -m venv "%APP_DIR%\.venv"
    if errorlevel 1 (
        echo [LOI] Khong tao duoc moi truong ao .venv.
        pause
        exit /b 1
    )
    set "PY_EXE=%APP_DIR%\.venv\Scripts\python.exe"
    "%PY_EXE%" -m pip install -r "%APP_DIR%\backend\requirements.txt"
    if errorlevel 1 (
        echo [LOI] Cai dat thu vien backend that bai.
        pause
        exit /b 1
    )
)

:: 4. Dong bo frontend\.env.local tu .env.example neu chua co
if not exist "%APP_DIR%\frontend\.env.local" (
    if exist "%APP_DIR%\frontend\.env.example" (
        echo [INFO] Tao frontend\.env.local tu .env.example...
        copy /Y "%APP_DIR%\frontend\.env.example" "%APP_DIR%\frontend\.env.local" >nul
    )
)

:: 5. Cai dat node_modules neu chua co
if not exist "%APP_DIR%\frontend\node_modules" (
    echo [INFO] Dang cai dat thu vien frontend ^(npm ci^)...
    pushd "%APP_DIR%\frontend"
    call npm ci
    if errorlevel 1 (
        popd
        echo [LOI] Cai dat thu vien frontend that bai.
        pause
        exit /b 1
    )
    popd
)

:: 6. Thiet lap bien moi truong cho AI01 + AI02 + AI03 + SQLite demo
if not defined CASHFLOW_DB_PATH set "CASHFLOW_DB_PATH=backend/data/ai03-demo.sqlite3"
if not defined CASHFLOW_INIT set "CASHFLOW_INIT=demo"
if not defined AI02_MODE set "AI02_MODE=local"

echo [INFO] CASHFLOW_DB_PATH = %CASHFLOW_DB_PATH%
echo [INFO] CASHFLOW_INIT    = %CASHFLOW_INIT%
echo [INFO] AI02_MODE        = %AI02_MODE%
echo.

:: 7. Khoi dong Backend FastAPI (cong 8000)
netstat -ano 2>nul | findstr /R /C:":8000 .*LISTENING" >nul
if not errorlevel 1 (
    echo [CANH BAO] Cong 8000 dang duoc su dung. Bo qua mo lai Backend.
) else (
    echo [1/2] Dang khoi dong Backend FastAPI tai http://127.0.0.1:8000 ...
    start "CashFlow Guard AI - Backend (8000)" /D "%APP_DIR%" cmd /k ""%PY_EXE%" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000"
)

:: 8. Khoi dong Frontend Next.js (cong 3000)
netstat -ano 2>nul | findstr /R /C:":3000 .*LISTENING" >nul
if not errorlevel 1 (
    echo [CANH BAO] Cong 3000 dang duoc su dung. Bo qua mo lai Frontend.
) else (
    echo [2/2] Dang khoi dong Frontend Next.js tai http://localhost:3000 ...
    start "CashFlow Guard AI - Frontend (3000)" /D "%APP_DIR%\frontend" cmd /k "npm run dev"
)

echo.
echo Dang cho he thong san sang...
timeout /t 4 /nobreak >nul

echo.
echo ============================================================
echo   He thong da khoi dong!
echo   - Dashboard dong tien : http://localhost:3000/dashboard
echo   - Man hinh trich xuat : http://localhost:3000
echo   - API Swagger Docs    : http://127.0.0.1:8000/docs
echo   Dong 2 cua so Backend/Frontend de dung he thong.
echo ============================================================
start "" "http://localhost:3000/dashboard"

endlocal
exit /b 0
