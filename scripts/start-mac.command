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

NEED_BUILD="$(node -e '
const fs = require("fs"), path = require("path");
const outputs = ["packages/core/dist/index.js", "apps/local-hub/dist/server/index.js", "apps/local-hub/dist/client/index.html"];
if (outputs.some((p) => !fs.existsSync(p))) { console.log("1"); process.exit(0); }
const oldestOut = Math.min(...outputs.map((p) => fs.statSync(p).mtimeMs));
function latest(target) {
  if (!fs.existsSync(target)) return 0;
  const st = fs.statSync(target);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = 0;
  for (const e of fs.readdirSync(target, { withFileTypes: true })) {
    max = Math.max(max, latest(path.join(target, e.name)));
  }
  return max;
}
const sources = ["packages/core/src", "apps/local-hub/server", "apps/local-hub/client/src", "apps/local-hub/client/index.html"];
console.log(sources.some((s) => latest(s) > oldestOut) ? "1" : "0");
')"
if [ "${NEED_BUILD}" = "1" ]; then
  echo "检测到首次构建或源码已更新，正在构建本地服务与前端页面…"
  npm run build
fi

PORT="${PROGRAM_HUB_PORT:-4310}"
URL="http://127.0.0.1:${PORT}"

if command -v lsof >/dev/null 2>&1; then
  PIDS="$(lsof -tiTCP:"${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -n "${PIDS}" ]; then
    for pid in ${PIDS}; do
      CMD="$(ps -p "${pid}" -o command= 2>/dev/null || true)"
      if echo "${CMD}" | grep -q "apps/local-hub/dist/server/index.js"; then
        echo "检测到旧版程序中心进程（PID ${pid}）占用端口 ${PORT}，正在停止并重启…"
        if command -v curl >/dev/null 2>&1; then
          curl -sf -m 3 -X POST -H "Origin: ${URL}" -H "Content-Type: application/json" \
            -d '{"confirm":true}' "${URL}/api/shutdown" >/dev/null 2>&1 || true
        fi
        for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
          if ! kill -0 "${pid}" 2>/dev/null; then
            break
          fi
          sleep 0.2
        done
        if kill -0 "${pid}" 2>/dev/null; then
          kill "${pid}" 2>/dev/null || true
        fi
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

if [ -n "${PROGRAM_HUB_DB_PATH:-}" ]; then
  LOG_DIR="$(dirname "${PROGRAM_HUB_DB_PATH}")/logs"
else
  LOG_DIR="${HOME}/.program-hub/logs"
fi
mkdir -p "${LOG_DIR}"
OUT_LOG="${LOG_DIR}/background.out.log"
ERR_LOG="${LOG_DIR}/background.err.log"

nohup node apps/local-hub/dist/server/index.js >> "${OUT_LOG}" 2>> "${ERR_LOG}" </dev/null &
SERVER_PID=$!

READY=0
for _ in $(seq 1 80); do
  if ! kill -0 "${SERVER_PID}" 2>/dev/null; then
    echo "启动失败：后台服务提前退出。请查看日志：${ERR_LOG}"
    exit 1
  fi
  if node -e '
    fetch(process.argv[1] + "/api/health", { signal: AbortSignal.timeout(800) })
      .then((r) => r.ok ? r.json() : Promise.reject())
      .then((d) => process.exit(d && d.status === "ok" && typeof d.version === "string" ? 0 : 1))
      .catch(() => process.exit(1));
  ' "${URL}" 2>/dev/null; then
    READY=1
    break
  fi
  sleep 0.25
done

if [ "${READY}" != "1" ]; then
  echo "启动失败：等待后台服务就绪超时。请查看日志：${ERR_LOG}"
  exit 1
fi

echo "程序中心已在后台启动：${URL}"
echo "现在可以关闭此窗口，网页右上角的电源按钮仍可停止服务。"
if [ "${PROGRAM_HUB_NO_BROWSER:-0}" != "1" ]; then
  open "${URL}" >/dev/null 2>&1 || true
fi
exit 0
