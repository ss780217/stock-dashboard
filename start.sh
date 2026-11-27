#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-8000}"

# Build frontend if dist doesn't exist
if [ ! -d "$ROOT_DIR/frontend/dist" ]; then
  echo "Building frontend..."
  (cd "$ROOT_DIR/frontend" && npm run build)
fi

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "你的Mac區域IP")"

echo ""
echo "============================================"
echo "  StockPulse TW 台股看盤儀表板已啟動"
echo "  電腦打開：http://localhost:${PORT}"
echo "  手機打開（同 Wi-Fi）：http://${LAN_IP}:${PORT}"
echo "============================================"
echo ""

cd "$ROOT_DIR/backend"
exec "$ROOT_DIR/backend/.venv/bin/python" run_server.py
