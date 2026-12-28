@echo off
chcp 65001 >nul
echo ====================================================================
echo   干线集装网络动态运力调度与决策系统 V1.0 — 一键启动脚本
echo ====================================================================
powershell -ExecutionPolicy Bypass -File "%~dp0start_app.ps1"
pause
