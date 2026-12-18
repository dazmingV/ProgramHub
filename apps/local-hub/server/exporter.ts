import { execFile } from "node:child_process";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync,
  realpathSync, unlinkSync, writeSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import type { ExportRecord, LocalHubSettings, ProgramRecord } from "@program-hub/core";
import { existingRoot, inside, rootPath, safeTarget } from "./paths.js";
import type { Repository } from "./repository.js";
import { bool, check, HubError, serial, string } from "./validation.js";
import { cleanFilter, writeZip } from "./zip.js";

export function buildRevealCommand(platform: string, targetPath: string) {
  if (platform === "darwin") return { command: "open", args: ["-R", targetPath] };
  if (platform === "win32") return { command: "explorer.exe", args: ["/select," + targetPath] };
  throw new HubError(400, "仅支持在 macOS 或 Windows 上定位。");
}

function source(settings: LocalHubSettings, program: ProgramRecord) {
  const root = existingRoot(settings.svnRootPath);
  const path = safeTarget(root, program.relativePath);
  const stat = lstatSync(path);
  if (program.kind === "hcp_dir") {
    check(stat.isDirectory() && readdirSync(path, { withFileTypes: true }).some((entry) =>
      entry.isFile() && /\.hcp$/iu.test(entry.name)), "目标不是有效的汇川工程。");
  } else {
    check(stat.isFile() && stat.size > 0 && /\.zip$/iu.test(path), "目标不是有效的压缩包路径。");
  }
  return { root, path };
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
  const target = safeTarget(root, relative(root, path));
  check(lstatSync(target).isFile(), "导出目标必须是普通文件。");
  return reveal(target);
}

async function revealFile(path: string) {
  const { command, args } = buildRevealCommand(process.platform, path);
  try {
    await promisify(execFile)(command, args, { shell: false });
  } catch {
    throw new HubError(500, "无法启动系统文件管理器。");
  }
  return { revealed: true };
}

function outputDirectory(configured: string, svn: string): string {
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

function copyZip(fd: number, path: string) {
  const input = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    const sizeBytes = fstatSync(input).size;
    let total = 0;
    for (let size; (size = readSync(input, buffer)) > 0;) {
      for (let at = 0; at < size;) at += writeSync(fd, buffer, at, size - at);
      total += size;
    }
    check(total === sizeBytes, "复制时源文件已变化。");
    const counts = { fileCount: 1, sizeBytes };
    return { before: counts, after: counts, archiveBytes: total };
  } finally {
    closeSync(input);
  }
}

export function exportProgram(settings: LocalHubSettings, program: ProgramRecord, options: {
  repository: Repository; cleanMode?: boolean; serialNumber?: string | null; notes?: string;
}) {
  const serialNumber = serial(options.serialNumber);
  const notes = options.notes === undefined ? "" : string(options.notes);
  const clean = options.cleanMode === undefined ? settings.defaultCleanExport : bool(options.cleanMode);
  const cleanMode = program.kind === "hcp_dir" && clean;
  const { root, path } = source(settings, program);
  const dir = outputDirectory(settings.exportRootPath, root);
  const filename = basename(path).normalize("NFC") + (program.kind === "hcp_dir" ? ".zip" : "");
  const output = createOutput(dir, filename);
  try {
    let stats;
    try {
      stats = program.kind === "zip_file" ? copyZip(output.fd, path)
        : writeZip(output.fd, path, cleanMode ? cleanFilter(settings.cleanExcludePatterns) : undefined);
    } finally {
      closeSync(output.fd);
    }
    const record = options.repository.createExportRecord({ programId: program.id, action: "export_zip",
      exportPath: output.path, serialNumber, notes, cleanMode });
    return { record, exportPath: output.path, ...stats };
  } catch (error) {
    // 仅回收本次以 wx 独占新建的未完成文件。
    try { unlinkSync(output.path); } catch { /* 保留原始异常 */ }
    throw error;
  }
}
