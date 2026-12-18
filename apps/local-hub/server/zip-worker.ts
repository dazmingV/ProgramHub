import { lstatSync, readdirSync } from "node:fs";
import { parentPort } from "node:worker_threads";
import type { ProgramRecord } from "@program-hub/core";
import { existingRoot, safeTarget } from "./paths.js";
import { check, HubError } from "./validation.js";
import { cleanFilter, copyZip, writeZip } from "./zip.js";

export interface ZipJob {
  fd: number;
  root: string;
  relativePath: string;
  kind: ProgramRecord["kind"];
  ino: number;
  dev: number;
  exclude: readonly string[] | undefined;
}

export type ZipStats = ReturnType<typeof writeZip>;
export type ZipReply = { stats: ZipStats } | Pick<HubError, "status" | "message">;

function run(job: ZipJob): ZipReply {
  try {
    const path = safeTarget(existingRoot(job.root), job.relativePath);
    const stat = lstatSync(path);
    check(stat.dev === job.dev && stat.ino === job.ino, "打包时源路径已变化。");
    if (job.kind === "hcp_dir") {
      check(stat.isDirectory() && readdirSync(path, { withFileTypes: true }).some((entry) =>
        entry.isFile() && /\.hcp$/iu.test(entry.name)), "目标不是有效的汇川工程。");
    }
    const stats = job.kind === "zip_file" ? copyZip(job.fd, path, job.ino, job.dev)
      : writeZip(job.fd, path, job.exclude ? cleanFilter(job.exclude) : undefined);
    return { stats };
  } catch (error) {
    if (error instanceof HubError) return { status: error.status, message: error.message };
    return { status: 500, message: "打包失败，请检查源文件、导出目录和磁盘空间。" };
  }
}

parentPort?.on("message", (job: ZipJob | null) => {
  if (job === null) parentPort?.close();
  else parentPort?.postMessage(run(job));
});
