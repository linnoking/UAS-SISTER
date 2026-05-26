@echo off
title Smart Souvenir - Java RMI Server
echo ========================================
echo   Smart Souvenir - Java RMI Server
echo ========================================
echo.

:: Compile Java
echo [1/2] Compiling Java sources...
if not exist out mkdir out
javac -d out -sourcepath java java/common/Barang.java java/common/TransactionService.java java/server/TransactionServer.java java/client/CashierClient.java java/client/ConcurrencyTest.java java/client/MiddlewareBenchmark.java

if %errorlevel% neq 0 (
    echo.
    echo ERROR: Compile gagal! Periksa kode Java.
    pause
    exit /b 1
)

echo [2/2] Compile sukses! Menjalankan server...
echo.
echo Java RMI Server  : localhost:1099
echo HTTP REST API    : http://localhost:8080
echo.
echo Endpoint reservasi: GET/POST /api/reservasi, POST /api/batal-reservasi
echo Jika RSV/BATAL di web error 404, pastikan server ini yang baru di-compile.
echo.
echo Tekan Ctrl+C untuk stop server.
echo ========================================
echo.

java -cp out server.TransactionServer
pause
