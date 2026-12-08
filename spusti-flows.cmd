@echo off
rem Flows: spustí lokálny server (skrytý, ak už nebeží) a otvorí appku v prehliadači.
rem Prvýkrát v Chrome/Edge: ikona "Inštalovať" v adresnom riadku = appka na plochu (PWA, funguje aj offline).
wscript "%~dp0flows-server.vbs"
timeout /t 1 /nobreak >nul
start "" http://localhost:8484/
