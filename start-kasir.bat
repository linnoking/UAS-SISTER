@echo off
title Smart Souvenir - Kasir CLI
echo ========================================
echo   Smart Souvenir - Kasir CLI
echo ========================================
echo.

set /p KASIR_ID="Masukkan ID Kasir (contoh: KASIR-1): "
if "%KASIR_ID%"=="" set KASIR_ID=KASIR-1

echo.
echo Menghubungkan sebagai %KASIR_ID%...
echo.

java -cp out client.CashierClient %KASIR_ID%
pause
