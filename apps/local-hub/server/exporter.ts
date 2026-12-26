import { execFile, type ExecFileException, type ExecFileOptions } from "node:child_process";
import {
  closeSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, unlinkSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { promisify } from "node:util";
import type { ExportRecord, LocalHubSettings, ProgramRecord } from "@program-hub/core";
import { existingRoot, inside, rootPath, safeTarget } from "./paths.js";
import type { Repository } from "./repository.js";
import { bool, check, HubError, serial, string } from "./validation.js";
import type { ZipJob, ZipReply, ZipStats } from "./zip-worker.js";

export function buildRevealCommand(platform: string, targetPath: string) {
  if (platform === "darwin") return { command: "open", args: ["-R", targetPath] };
  if (platform === "win32") {
    // Explorer 解析 /select, 后的路径，保留参数分隔符，只给路径加引号。
    check(!targetPath.includes('"'), "定位路径含无效字符。");
    return { command: "explorer.exe", args: ['/select,"' + targetPath + '"'] };
  }
  throw new HubError(400, "仅支持在 macOS 或 Windows 上定位。");
}

function source(settings: LocalHubSettings, program: ProgramRecord, inspect = true) {
  const root = existingRoot(settings.svnRootPath);
  const path = safeTarget(root, program.relativePath);
  const stat = lstatSync(path);
  if (program.kind === "hcp_dir") {
    check(stat.isDirectory() && (!inspect || readdirSync(path, { withFileTypes: true }).some((entry) =>
      entry.isFile() && /\.hcp$/iu.test(entry.name))), "目标不是有效的汇川工程。");
  } else {
    check(stat.isFile() && stat.size > 0 && /\.zip$/iu.test(path), "目标不是有效的压缩包路径。");
  }
  return { root, path, ino: stat.ino, dev: stat.dev };
}

export async function revealProgram(settings: LocalHubSettings, program: ProgramRecord) {
  const { path } = source(settings, program);
  return revealFile(path);
}

export async function revealExportRecord(
  settings: LocalHubSettings, record: ExportRecord, reveal = revealFile,
) {
  check(record.exportPath, "该记录没有导出文件。");
  const path = rootPath(record.exportPath);
  const root = existingRoot(settings.exportRootPath);
  check(inside(root, path), "文件不在本机导出目录内，请确认导出设置。");
  const target = safeTarget(root, relative(root, path), "导出文件不存在，可能已被移动或删除。");
  check(lstatSync(target).isFile(), "导出目标必须是普通文件。");
  return reveal(target);
}

export async function revealFile(path: string, platform: NodeJS.Platform = process.platform,
  run: (command: string, args: string[], options: ExecFileOptions) => Promise<unknown> = promisify(execFile)) {
  const { command, args } = buildRevealCommand(platform, path);
  try {
    await run(command, args, { shell: false, windowsVerbatimArguments: platform === "win32" });
  } catch (error) {
    const exit = error as ExecFileException | null;
    if (platform !== "win32" || command !== "explorer.exe" || exit?.code !== 1 || exit.signal || exit.killed) {
      throw new HubError(500, "无法启动系统文件管理器。");
    }
  }
  return { revealed: true };
}

function outputDirectory(configured: string, svn: string): string {
  check(configured.trim(), "请先在「词典与设置」中配置导出目录。");
  const path = rootPath(configured);
  let ancestor = path;
  while (!lstatSync(ancestor, { throwIfNoEntry: false })) {
    check(dirname(ancestor) !== ancestor, "导出目录不可用。");
    ancestor = dirname(ancestor);
  }
  const actual = existingRoot(ancestor);
  const target = resolve(actual, relative(ancestor, path));
  check(target !== svn && !inside(svn, target), "禁止向 SVN 目录导出。");
  for (let parent = actual; ; parent = dirname(parent)) {
    check(!lstatSync(join(parent, ".svn"), { throwIfNoEntry: false }), "禁止向 SVN 工作副本导出。");
    if (dirname(parent) === parent) break;
  }
  mkdirSync(path, { recursive: true });
  const dir = realpathSync(path);
  check(dir === target && dir !== svn && !inside(svn, dir), "导出目录发生变化。");
  return dir;
}

function createOutput(dir: string, filename: string) {
  const ext = extname(filename);
  const stem = basename(filename, ext);
  const stamp = new Date().toISOString().replace(/[-:.]/gu, "");
  for (let n = 0; n < 1000; n++) {
    const suffix = n === 0 ? "" : "_" + stamp + (n > 1 ? "_" + n : "");
    const path = resolve(dir, stem + suffix + ext);
    check(inside(dir, path), "导出文件超出目录范围。");
    try {
      return { path, fd: openSync(path, "wx", 0o600) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new HubError(409, "导出文件重名，请更换导出目录。");
}

// 每个服务复用一个线程。同步打包按消息顺序完成，避免多次点击同时占满 CPU 和内存。
export class ZipQueue {
  private worker?: Worker;
  private readonly pending: { resolve: (stats: ZipStats) => void; reject: (error: Error) => void }[] = [];

  start() {
    if (this.worker) return this.worker;
    const worker = import.meta.url.endsWith(".ts")
      ? new Worker(`import(${JSON.stringify(import.meta.resolve("tsx/esm/api"))})
          .then(({ tsImport }) => tsImport("./zip-worker.ts", ${JSON.stringify(import.meta.url)}))`,
        { eval: true })
      : new Worker(new URL("./zip-worker.js", import.meta.url));
    this.worker = worker;
    worker.on("message", (reply: ZipReply) => {
      const job = this.pending.shift();
      if ("stats" in reply) job?.resolve(reply.stats);
      else job?.reject(new HubError(reply.status, reply.message));
    });
    let failure: Error | undefined;
    worker.once("error", (err) => { failure = err; });
    worker.once("exit", () => {
      delete this.worker;
      for (const job of this.pending.splice(0)) job.reject(failure ?? new HubError(500, "打包线程意外退出。"));
    });
    return worker;
  }

  run(job: ZipJob) {
    return new Promise<ZipStats>((resolve, reject) => {
      this.start().postMessage(job);
      this.pending.push({ resolve, reject });
    });
  }

  close() {
    this.worker?.postMessage(null);
  }
}

export async function exportProgram(settings: LocalHubSettings, program: ProgramRecord, options: {
  repository: Repository; queue?: ZipQueue; cleanMode?: boolean; serialNumber?: string | null; notes?: string;
}) {
  const serialNumber = serial(options.serialNumber);
  const notes = options.notes === undefined ? "" : string(options.notes);
  const clean = options.cleanMode === undefined ? settings.defaultCleanExport : bool(options.cleanMode);
  const cleanMode = program.kind === "hcp_dir" && clean;
  const { root, path, ino, dev } = source(settings, program, false);
  const dir = outputDirectory(settings.exportRootPath, root);
  const filename = basename(path).normalize("NFC") + (program.kind === "hcp_dir" ? ".zip" : "");
  const output = createOutput(dir, filename);
  const queue = options.queue ?? new ZipQueue();
  try {
    let stats;
    try {
      stats = await queue.run({ fd: output.fd, root, relativePath: program.relativePath, ino, dev,
        kind: program.kind, exclude: cleanMode ? settings.cleanExcludePatterns : undefined });
    } finally {
      if (!options.queue) queue.close();
      closeSync(output.fd);
    }
    const record = options.repository.createExportRecord({ programId: program.id, action: "export_zip",
      exportPath: output.path, serialNumber, notes, cleanMode }, program);
    return { record, exportPath: output.path, ...stats };
  } catch (error) {
    // 仅回收本次以 wx 独占新建的未完成文件。
    try { unlinkSync(output.path); } catch { /* 保留原始异常 */ }
    throw error;
  }
}
