@echo off
title Smart Souvenir - Concurrency Test
echo ========================================
echo   Smart Souvenir - Concurrency Test
echo   (10 kasir scan bersamaan)
echo ========================================
echo.
echo Pastikan Java server sudah berjalan!
echo.
pause

java -cp out client.ConcurrencyTest
pause
