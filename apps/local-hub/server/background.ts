import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveDefaultDbPath } from "./db.js";

export interface BackgroundLaunchConfig {
  entry: string;
  env: Record<string, string>;
  stdout: string;
  stderr: string;
}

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
  try {
    const child = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], {
      shell: false, detached: true, windowsHide: true, stdio: "ignore",
    });
    child.once("error", () => console.log("请在浏览器中打开", url));
    child.unref();
  } catch {
    console.log("请在浏览器中打开", url);
  }
}

export function buildLaunchConfig(entry: string, env: NodeJS.ProcessEnv,
  stdout: string, stderr: string): BackgroundLaunchConfig {
  const forwarded: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith("PROGRAM_HUB_") && typeof value === "string") forwarded[key] = value;
  }
  forwarded.PROGRAM_HUB_SKIP_BROWSER = "1";
  return { entry, env: forwarded, stdout, stderr };
}

const WMI_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()",
  "$startup.ShowWindow = 0",
  "$result = ([wmiclass]'Win32_Process').Create($env:PROGRAM_HUB_LAUNCH_COMMAND, $env:PROGRAM_HUB_LAUNCH_CWD, $startup)",
  "if ($result.ReturnValue -ne 0) { Write-Error ('创建后台进程失败，返回码 ' + $result.ReturnValue); exit 5 }",
  "Write-Output ('PID=' + $result.ProcessId)",
].join("; ");

function launchWithWmi(command: string, cwd: string): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", WMI_SCRIPT], {
      encoding: "utf8", windowsHide: true, timeout: 20000, maxBuffer: 64 * 1024,
      env: { ...process.env, PROGRAM_HUB_LAUNCH_COMMAND: command, PROGRAM_HUB_LAUNCH_CWD: cwd },
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
        return;
      }
      const match = /PID=(\d+)/u.exec(stdout);
      if (!match) { reject(new Error("无法确认后台进程编号。")); return; }
      resolvePromise(Number(match[1]));
    });
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 由系统后台创建隐藏服务进程；当前终端只等待就绪，可退出且不影响服务。 */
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
  const configPath = join(logDir, `launch-${process.pid}.json`);
  const daemon = join(import.meta.dirname, "daemon.js");
  writeFileSync(configPath, JSON.stringify(buildLaunchConfig(target, process.env, stdoutPath, stderrPath)));

  const command = `"${process.execPath}" "${daemon}" "${configPath}"`;
  const cwd = dirname(target);
  let pid: number | undefined;
  try {
    pid = await launchWithWmi(command, cwd);
  } catch {
    // 系统后台创建失败时退回独立进程方式。
    const fallback = spawn(process.execPath, [daemon, configPath], {
      cwd, detached: true, windowsHide: true, stdio: "ignore", env: process.env,
    });
    fallback.once("error", () => { /* 由健康检查超时报错 */ });
    fallback.unref();
    pid = fallback.pid;
  }

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await healthy(port)) {
      console.log(`程序中心已在后台启动：http://127.0.0.1:${port}`);
      console.log("现在可以关闭此窗口，网页中的关闭按钮仍会停止服务。");
      openBrowser(port);
      return;
    }
    if (pid !== undefined && !alive(pid)) {
      throw new Error(`后台服务提前退出。请查看日志：${stderrPath}`);
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`等待后台服务就绪超时，请检查日志：${stderrPath}`);
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : "";
if (invoked && invoked === fileURLToPath(import.meta.url)) {
  const entry = process.argv[2] ?? "";
  startInBackground(entry).then(() => { process.exit(0); }, (error: unknown) => {
    console.error("启动失败：", error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}