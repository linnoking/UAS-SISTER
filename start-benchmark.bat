@echo off
title Smart Souvenir - Middleware Benchmark
echo ========================================
echo   Middleware Benchmark (RMI vs REST)
echo ========================================
echo.
echo Pastikan Java server sudah berjalan (start-server.bat)!
echo.
echo Opsi: start-benchmark.bat [iterasi] [rfid]
echo Contoh: start-benchmark.bat 100 RF-002
echo.
pause

if "%~1"=="" (
    java -cp out client.MiddlewareBenchmark
) else if "%~2"=="" (
    java -cp out client.MiddlewareBenchmark %1
) else (
    java -cp out client.MiddlewareBenchmark %1 %2
)
pause
