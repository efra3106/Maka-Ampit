@echo off
REM Jalankan server lokal Santa Claus Photo Booth
REM Hasil unduhan otomatis tersimpan di folder "output"
cd /d "%~dp0"
node server.js
pause
