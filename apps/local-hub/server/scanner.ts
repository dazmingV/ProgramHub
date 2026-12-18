import { lstatSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { compareCodePoint, type LocalHubSettings, type ProgramRecord } from "@program-hub/core";
import { existingRoot } from "./paths.js";
import { check, relativeKey } from "./validation.js";

export type ScannedProgram = Pick<ProgramRecord,
  "relativePath" | "displayName" | "kind" | "fileCount" | "sizeBytes" | "sourceUpdatedAt">;

const noise = new Set([".svn", ".git", ".ds_store", "thumbs.db"]);

export function scanPrograms(settings: Pick<LocalHubSettings, "svnRootPath" | "ignoredDirs">) {
  const start = performance.now();
  const root = existingRoot(settings.svnRootPath);
  const ignored = new Set(settings.ignoredDirs.map(relativeKey));
  const entries: ScannedProgram[] = [];
  let skippedIgnoredDirs = 0;
  let skippedSymlinks = 0;

  function walk(dir: string, key: string, parent?: { count: number; size: number; latest: number }) {
    const children = readdirSync(dir, { withFileTypes: true }).filter((item) => {
      if (item.isSymbolicLink()) {
        skippedSymlinks++;
        return false;
      }
      if (noise.has(item.name.toLowerCase())) return false;
      if (item.isDirectory() && ignored.has(posix.join(key, item.name.normalize("NFC")))) {
        skippedIgnoredDirs++;
        return false;
      }
      return item.isDirectory() || item.isFile();
    });
    // 工程内部共用统计对象，只累计文件，不再识别子程序。
    const project = parent ?? (children.some((item) => item.isFile() && /\.hcp$/iu.test(item.name))
      ? { count: 0, size: 0, latest: -Infinity } : undefined);
    check(key || !project, "请将 SVN 根目录设置为工程的上级目录。");
    for (const item of children) {
      const path = join(dir, item.name);
      const relativePath = posix.join(key, item.name.normalize("NFC"));
      if (item.isDirectory()) {
        walk(path, relativePath, project);
      } else if (project || /\.zip$/iu.test(item.name)) {
        const stat = lstatSync(path);
        check(stat.isFile(), "扫描时目录已变化，请重试。");
        if (project) {
          project.count++;
          project.size += stat.size;
          project.latest = Math.max(project.latest, stat.mtimeMs);
        } else if (stat.size > 0) {
          entries.push({ relativePath: relativeKey(relativePath), displayName: posix.basename(relativePath),
            kind: "zip_file", fileCount: 1, sizeBytes: stat.size, sourceUpdatedAt: stat.mtime.toISOString() });
        }
      }
    }
    if (project && !parent) {
      entries.push({ relativePath: relativeKey(key), displayName: posix.basename(key), kind: "hcp_dir",
        fileCount: project.count, sizeBytes: project.size, sourceUpdatedAt: new Date(project.latest).toISOString() });
    }
  }
  walk(root, "");
  entries.sort((a, b) => compareCodePoint(a.relativePath, b.relativePath));
  return { entries, skippedIgnoredDirs, skippedSymlinks, durationMs: Math.round(performance.now() - start) };
}
