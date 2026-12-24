import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";

export interface LaunchConfig {
  entry: string;
  env?: Record<string, string>;
  stdout?: string;
  stderr?: string;
}

function format(values: unknown[]): string {
  return values.map((value) => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.stack ?? value.message;
    return String(value);
  }).join(" ");
}

/** 由系统后台创建的隐藏进程：恢复启动配置并把日志写入文件，再加载真正的服务入口。 */
export async function boot(configPath: string): Promise<void> {
  const config = JSON.parse(readFileSync(configPath, "utf8")) as LaunchConfig;
  rmSync(configPath, { force: true });
  const env = config.env ?? {};
  for (const [key, value] of Object.entries(env)) process.env[key] = value;
  if (config.stdout) {
    process.env.PROGRAM_HUB_LOG_OUT = config.stdout;
    console.log = (...values: unknown[]) => { appendFileSync(config.stdout!, format(values) + "\n"); };
  }
  if (config.stderr) {
    process.env.PROGRAM_HUB_LOG_ERR = config.stderr;
    console.error = (...values: unknown[]) => { appendFileSync(config.stderr!, format(values) + "\n"); };
    console.warn = console.error;
  }
  await import(pathToFileURL(config.entry).href);
}

const invoked = process.argv[1] ? process.argv[1] : "";
if (invoked.toLowerCase().endsWith("daemon.js") && process.argv[2]) {
  boot(process.argv[2]).catch((error: unknown) => {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    try { appendFileSync(process.env.PROGRAM_HUB_LOG_ERR ?? "background.err.log", message + "\n"); } catch { /* ignore */ }
    process.exitCode = 1;
  });
}