// 绿色版独立启动器。旧进程完全退出后再备份，新版本与当前版本永不共用程序目录。
import { execFile, fork } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { resolveDefaultDbPath } from "./db.js";
import { existingRoot, safeTarget } from "./paths.js";
import { validateRelease } from "./release.js";
import { checkDestination } from "./updates.js";
import { check } from "./validation.js";

const home = existingRoot(resolve(import.meta.dirname, "../.."));
const pointer = join(home, "active.txt");
const database = resolve(resolveDefaultDbPath());
const url = (port: number) => "http://127.0.0.1:" + port;

function versionRoot(id: string) {
  if (!id) return home;
  check(/^version-[a-f0-9-]{36}$/u.test(id), "版本目录无效。");
  return existingRoot(safeTarget(home, id));
}

function start(id: string, db: string, trial = false, rollback = false) {
  const root = versionRoot(id);
  const release = validateRelease(JSON.parse(readFileSync(safeTarget(root, "app/release.json"), "utf8")));
  const outLog = process.env.PROGRAM_HUB_LOG_OUT;
  const errLog = process.env.PROGRAM_HUB_LOG_ERR;
  let stdio: Array<"ignore" | "ipc" | number> | undefined;
  if (outLog && errLog) {
    const stdout = openSync(outLog, "a");
    const stderr = openSync(errLog, "a");
    stdio = ["ignore", stdout, stderr, "ipc"];
    const child = fork(safeTarget(root, "app/server/index.js"), [], {
      execPath: process.platform === "win32" ? safeTarget(root, "runtime/node.exe") : process.execPath,
      cwd: root, execArgv: [], stdio,
      env: { ...process.env, PROGRAM_HUB_HOME: home, PROGRAM_HUB_DB_PATH: db,
        PROGRAM_HUB_TRIAL: trial ? "1" : "0", PROGRAM_HUB_ROLLBACK: rollback ? "1" : "0" },
    });
    closeSync(stdout);
    closeSync(stderr);
    return monitor(child, release, trial);
  }
  const child = fork(safeTarget(root, "app/server/index.js"), [], {
    execPath: process.platform === "win32" ? safeTarget(root, "runtime/node.exe") : process.execPath,
    cwd: root, execArgv: [],
    env: { ...process.env, PROGRAM_HUB_HOME: home, PROGRAM_HUB_DB_PATH: db,
      PROGRAM_HUB_TRIAL: trial ? "1" : "0", PROGRAM_HUB_ROLLBACK: rollback ? "1" : "0" },
  });
  return monitor(child, release, trial);
}

function monitor(child: ReturnType<typeof fork>, release: ReturnType<typeof validateRelease>, trial: boolean) {
  let next: string | null = null;
  const interrupt = () => { child.kill("SIGTERM"); };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  const exited = new Promise<number>((done) => {
    child.once("close", (code) => {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
      done(code ?? 1);
    });
  });
  const ready = new Promise<number>((done, fail) => {
    child.once("error", fail);
    child.once("exit", () => fail(new Error("服务未成功启动。")));
    const timer = setTimeout(() => fail(new Error("启动超时。")), 20000);
    child.once("close", () => clearTimeout(timer));
    child.on("message", (message: { ready?: number; folder?: string }) => {
      if (typeof message.folder === "string" && !trial) next = message.folder;
      if (!message.ready) return;
      const port = message.ready;
      void (async () => {
        const response = await fetch(url(port) + "/api/health", { signal: AbortSignal.timeout(5000) });
        const health = await response.json();
        check(response.ok && health.version === release.version && health.status === "ok", "版本健康检查失败。");
        clearTimeout(timer);
        done(port);
      })().catch(fail);
    });
  });
  return { ready, exited, next: () => next, interrupt };
}

async function preflight(id: string) {
  checkDestination(dirname(database), "");
  const source = new DatabaseSync(database, { readOnly: true });
  let dir: string;
  try {
    const settings = source.prepare("SELECT value FROM settings WHERE key='svnRootPath'").get();
    const svn = settings ? JSON.parse(String(settings.value)) : "";
    checkDestination(home, svn);
    checkDestination(dirname(database), svn);
    dir = mkdtempSync(join(dirname(database), "upgrade-"));
    await backup(source, join(dir, "backup.sqlite"));
  } finally { source.close(); }
  const test = join(dir, "trial.sqlite");
  copyFileSync(join(dir, "backup.sqlite"), test);
  let candidate: ReturnType<typeof start> | undefined;
  try {
    candidate = start(id, test, true);
    const port = await candidate.ready;
    const origin = url(port);
    const page = await fetch(origin, { signal: AbortSignal.timeout(5000) });
    check(page.ok && (await page.text()).includes('id="root"'), "前端预检失败。");
    const response = await fetch(origin + "/api/shutdown", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: '{"confirm":true}', signal: AbortSignal.timeout(5000),
    });
    check(response.ok && (await response.json()).stopped, "预检服务退出失败。");
  } finally {
    if (candidate) {
      candidate.interrupt();
      await candidate.exited;
    }
    for (const suffix of ["", "-wal", "-shm"]) rmSync(test + suffix, { force: true });
  }
}

async function run() {
  checkDestination(home, "");
  checkDestination(dirname(database), "");
  let active = existsSync(pointer) ? readFileSync(safeTarget(home, "active.txt"), "utf8").trim() : "";
  let next: string | null = null;
  let rollback = false;
  while (true) {
    let service: ReturnType<typeof start> | undefined;
    let port: number;
    try {
      if (next !== null) await preflight(next);
      service = start(next === null ? active : next, database, false, rollback);
      port = await service.ready;
      if (next !== null) {
        const temp = join(home, next + ".txt");
        writeFileSync(temp, next, { flag: "wx" });
        renameSync(temp, pointer);
        active = next;
      }
    } catch (error) {
      if (service) { service.interrupt(); await service.exited; }
      if (next === null) throw error;
      console.error("新版启动失败，正在重新启动原版本。");
      next = null;
      rollback = true;
      continue;
    }
    if (next === null && !rollback && process.platform === "win32"
      && process.env.PROGRAM_HUB_SKIP_BROWSER !== "1" && process.env.PROGRAM_HUB_NO_BROWSER !== "1") {
      execFile("rundll32.exe", ["url.dll,FileProtocolHandler", url(port)], { shell: false },
        (error) => { if (error) console.log("请在浏览器中打开", url(port)); });
    }
    rollback = false;
    const code = await service.exited;
    next = service.next();
    if (code || next === null) return code;
  }
}

run().then((code) => { process.exitCode = code; }, (error) => {
  console.error("启动失败。请确认已完整解压，目录可写，且没有重复启动。", error.message);
  process.exitCode = 1;
});
