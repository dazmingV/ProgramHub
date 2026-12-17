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
(sleep 1 && open "http://127.0.0.1:${PORT}") >/dev/null 2>&1 &
exec npm run start
