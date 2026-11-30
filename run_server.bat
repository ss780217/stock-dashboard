@echo off
cd /d d:\Repo\stock-dashboard\backend
if not exist data mkdir data
echo [%date% %time%] Starting StockPulse TW on port 8000... >> data\server.log
.\.venv\Scripts\uvicorn.exe main:app --host 0.0.0.0 --port 8000 >> data\server.log 2>&1
