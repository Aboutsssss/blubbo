#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "请先安装 Node.js LTS：https://nodejs.org/ / Please install Node.js LTS." >&2
  exit 1
fi
if [[ ! -d node_modules/playwright-core ]]; then
  npm install --no-audit --no-fund
fi

port="${PORT:-8795}"
url="http://127.0.0.1:$port"

open_browser() {
  if [[ "$(uname -s)" == Darwin ]]; then
    open "$url" || true
  elif command -v xdg-open >/dev/null 2>&1; then
    if [[ -n "${DISPLAY:-}" || -n "${WAYLAND:-}" ]]; then
      xdg-open "$url" >/dev/null 2>&1 || true
    fi
  fi
}

health() {
  node -e 'fetch(process.argv[1]+"/api/health",{signal:AbortSignal.timeout(800)}).then(r=>r.json()).then(d=>process.exit(d.name==="Blubbo"?0:1)).catch(()=>process.exit(1))' "$url"
}

if health; then
  echo "Blubbo 已在运行 / Already running: $url"
  open_browser
  exit 0
fi

(
  for _ in $(seq 1 50); do
    if health; then
      open_browser
      exit 0
    fi
    sleep 0.2
  done
) &
exec npm start
