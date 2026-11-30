Set WshShell = CreateObject("WScript.Shell")
' Stop any existing StockPulse uvicorn listening on port 8000 before starting cleanly
WshShell.Run "powershell -NoProfile -WindowStyle Hidden -Command ""Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }""", 0, True
WshShell.Run """d:\Repo\stock-dashboard\run_server.bat""", 0, False
