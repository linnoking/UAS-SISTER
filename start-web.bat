@echo off
title Smart Souvenir - Web Dashboard
echo ========================================
echo   Smart Souvenir - Web Dashboard
echo ========================================
echo.
echo Pastikan Java server sudah berjalan dulu!
echo (jalankan start-server.bat di terminal lain)
echo.

cd web

:: Install dependencies jika node_modules belum ada
if not exist node_modules (
    echo [1/2] Installing npm dependencies...
    npm install
    echo.
)

echo [2/2] Menjalankan Web Dashboard...
echo.
echo Buka browser di: http://localhost:3000
echo Tekan Ctrl+C untuk stop.
echo ========================================
echo.

npm run dev
pause
