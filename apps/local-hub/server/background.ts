import { execFile, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveDefaultDbPath } from "./db.js";

export function configuredPort(value = process.env.PROGRAM_HUB_PORT): number {
  const parsed = Number(value ?? "4310");
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : 4310;
}

export function isProgramHubHealth(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return data.status === "ok" && typeof data.version === "string"
    && typeof data.nodeVersion === "string" && typeof data.dbPath === "string";
}

async function healthy(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(800),
    });
    return response.ok && isProgramHubHealth(await response.json());
  } catch {
    return false;
  }
}

function openBrowser(port: number): void {
  if (process.env.PROGRAM_HUB_NO_BROWSER === "1") return;
  const url = `http://127.0.0.1:${port}`;
  execFile("rundll32.exe", ["url.dll,FileProtocolHandler", url], { shell: false }, (error) => {
    if (error) console.log("请在浏览器中打开", url);
  });
}

/** 启动独立隐藏进程；当前终端只负责等待就绪，可随后退出而不影响服务。 */
export async function startInBackground(entry: string): Promise<void> {
  if (process.platform !== "win32") throw new Error("后台启动器仅用于 Windows。");
  const target = resolve(entry);
  if (!existsSync(target)) throw new Error("后台服务入口不存在。");
  const port = configuredPort();
  if (await healthy(port)) {
    console.log("程序中心已经在运行，正在打开页面。");
    openBrowser(port);
    return;
  }

  const logDir = join(dirname(resolveDefaultDbPath()), "logs");
  mkdirSync(logDir, { recursive: true });
  const stdoutPath = join(logDir, "background.out.log");
  const stderrPath = join(logDir, "background.err.log");
  const stdout = openSync(stdoutPath, "a");
  const stderr = openSync(stderrPath, "a");
  let child;
  try {
    child = spawn(process.execPath, [target], {
      cwd: dirname(target), detached: true, windowsHide: true,
      stdio: ["ignore", stdout, stderr],
      env: { ...process.env, PROGRAM_HUB_SKIP_BROWSER: "1" },
    });
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
  child.unref();
  const status: { failure: Error | null } = { failure: null };
  child.once("error", (error) => { status.failure = error; });
  child.once("exit", (code) => { status.failure = new Error(`后台服务提前退出（代码 ${code ?? "未知"}）。`); });

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await healthy(port)) {
      console.log(`程序中心已在后台启动：http://127.0.0.1:${port}`);
      console.log("现在可以关闭此窗口，网页中的关闭按钮仍会停止服务。");
      openBrowser(port);
      return;
    }
    if (status.failure) throw new Error(`${status.failure.message} 日志：${stderrPath}`);
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`等待后台服务就绪超时，请检查日志：${stderrPath}`);
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : "";
if (invoked && invoked === fileURLToPath(import.meta.url)) {
  const entry = process.argv[2] ?? "";
  startInBackground(entry).catch((error: unknown) => {
    console.error("启动失败：", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
