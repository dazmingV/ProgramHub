#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${ROOT_DIR}"

if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js，请先安装 Node.js 24。"
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR}" != "24" ]; then
  echo "当前 Node.js 版本为 $(node -v)，推荐使用 Node.js 24。"
fi

if [ ! -d "node_modules" ]; then
  echo "首次启动：正在安装本地依赖…"
  npm install
fi

if [ ! -f "apps/local-hub/dist/server/index.js" ] || [ ! -f "apps/local-hub/dist/client/index.html" ]; then
  echo "正在构建本地服务与前端页面…"
  npm run build
fi

PORT="${PROGRAM_HUB_PORT:-4310}"
if command -v lsof >/dev/null 2>&1; then
  PIDS="$(lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -n "${PIDS}" ]; then
    for pid in ${PIDS}; do
      CMD="$(ps -p "${pid}" -o command= 2>/dev/null || true)"
      if echo "${CMD}" | grep -q "apps/local-hub/dist/server/index.js"; then
        echo "检测到旧版程序中心进程（PID ${pid}）占用端口 ${PORT}，正在停止并重启…"
        kill "${pid}" 2>/dev/null || true
      else
        echo "端口 ${PORT} 已被其他程序占用（PID ${pid}：${CMD}），请更换 PROGRAM_HUB_PORT 后重试。"
        exit 1
      fi
    done
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      if [ -z "$(lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)" ]; then
        break
      fi
      sleep 0.2
    done
  fi
fi

(sleep 1 && open "http://127.0.0.1:${PORT}") >/dev/null 2>&1 &
exec npm run start
