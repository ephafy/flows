@echo off
chcp 65001 >nul
rem Flows: nahrá všetky zmeny na GitHub a zverejní ich na https://ephafy.github.io/flows/
rem Voliteľne popis zmeny:  zverejnit.cmd "opravený import z Quizletu"
node "%~dp0zverejnit.js" %*
echo.
pause
