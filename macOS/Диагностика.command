#!/bin/bash
set -e
cd "$(dirname "$0")/.."

URL="http://127.0.0.1:8080"

if curl -fsS "$URL" >/dev/null 2>&1; then
  open "$URL"
  exit 0
fi

if command -v python3 >/dev/null 2>&1; then
  python3 server.py &
elif command -v node >/dev/null 2>&1; then
  node server.mjs &
else
  echo "Для запуска установите Python 3 или Node.js."
  echo "Python: https://www.python.org/downloads/macos/"
  echo "Node.js: https://nodejs.org/"
  read -r -p "Нажмите Enter, чтобы закрыть окно…"
  exit 1
fi

SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT INT TERM
sleep 1
open "$URL"
echo "Редактор запущен. Не закрывайте это окно, пока работаете."
wait "$SERVER_PID"
