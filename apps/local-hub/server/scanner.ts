import { createHash } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { compareCodePoint, type LocalHubSettings, type ProgramRecord } from "@program-hub/core";
import { existingRoot } from "./paths.js";
import { check, relativeKey } from "./validation.js";

export type ScannedProgram = Pick<ProgramRecord,
  "relativePath" | "displayName" | "kind" | "fileCount" | "sizeBytes" | "sourceUpdatedAt">;

type Skips = { skippedIgnoredDirs: number; skippedSymlinks: number };
type Fingerprint = Skips & { hash: string; entry: ScannedProgram };
export type ScanCache = { scope: string; items: Fingerprint[] };
type Directory = { path: string; key: string };
type Project = Skips & { key: string; hash: string; fileCount: number; sizeBytes: number; latest: number };

const noise = new Set([".svn", ".git", ".ds_store", "thumbs.db"]);
const counters = (): Skips => ({ skippedIgnoredDirs: 0, skippedSymlinks: 0 });
const yieldLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function scanPrograms(settings: Pick<LocalHubSettings, "svnRootPath" | "ignoredDirs">,
  previous?: ScanCache) {
  const start = performance.now();
  const root = existingRoot(settings.svnRootPath);
  const ignored = new Set(settings.ignoredDirs.map(relativeKey));
  const scope = JSON.stringify([root, [...ignored].sort(compareCodePoint)]);
  const prior = new Map(previous?.scope === scope ? previous.items.map((p) => [p.entry.relativePath, p]) : []);
  const items: Fingerprint[] = [];
  const skips = counters();
  let reused = 0;
  let visitedDirs = 0;

  function collectProject(dirPath: string, dirKey: string, totals: Project, dirs: Directory[], files: string[]) {
    const stack: { path: string; key: string; dirs?: Directory[]; files?: string[] }[] = [
      { path: dirPath, key: dirKey, dirs, files },
    ];
    while (stack.length > 0) {
      const current = stack.pop()!;
      let curDirs = current.dirs;
      let curFiles = current.files;
      if (!curDirs || !curFiles) {
        const stat = lstatSync(current.path);
        check(stat.isDirectory(), "扫描时目录已变化，请重试。");
        curDirs = [];
        curFiles = [];
        for (const item of readdirSync(current.path, { withFileTypes: true })) {
          if (item.isSymbolicLink()) { totals.skippedSymlinks++; continue; }
          if (noise.has(item.name.toLowerCase())) continue;
          if (item.isDirectory()) {
            const relative = posix.join(current.key, item.name.normalize("NFC"));
            if (ignored.has(relative)) { totals.skippedIgnoredDirs++; continue; }
            curDirs.push({ path: join(current.path, item.name), key: relative });
          } else if (item.isFile()) {
            curFiles.push(item.name);
          }
        }
      }
      for (const name of curFiles) {
        const stat = lstatSync(join(current.path, name));
        check(stat.isFile(), "扫描时文件已变化，请重试。");
        totals.fileCount++;
        totals.sizeBytes += stat.size;
        totals.latest = Math.max(totals.latest, stat.mtimeMs);
      }
      for (const sub of curDirs) stack.push(sub);
    }
  }

  const queue: Directory[] = [{ path: root, key: "" }];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    if (++visitedDirs % 24 === 0) await yieldLoop();
    const { path, key } = queue[cursor]!;
    const info = lstatSync(path);
    check(info.isDirectory(), "扫描时目录已变化，请重试。");
    const children = readdirSync(path, { withFileTypes: true });
    const localSkips = counters();
    const dirs: Directory[] = [];
    const files: string[] = [];
    const hcpFiles: string[] = [];
    for (const item of children) {
      if (item.isSymbolicLink()) { localSkips.skippedSymlinks++; continue; }
      if (noise.has(item.name.toLowerCase())) continue;
      if (item.isDirectory()) {
        const relative = posix.join(key, item.name.normalize("NFC"));
        if (ignored.has(relative)) { localSkips.skippedIgnoredDirs++; continue; }
        dirs.push({ path: join(path, item.name), key: relative });
      } else if (item.isFile()) {
        files.push(item.name);
        if (/\.hcp$/iu.test(item.name)) hcpFiles.push(item.name);
      }
    }

    if (hcpFiles.length === 0) {
      skips.skippedSymlinks += localSkips.skippedSymlinks;
      skips.skippedIgnoredDirs += localSkips.skippedIgnoredDirs;
      queue.push(...dirs);
      for (const name of files) {
        if (!/\.zip$/iu.test(name)) continue;
        const stat = lstatSync(join(path, name));
        check(stat.isFile(), "扫描时文件已变化，请重试。");
        if (!stat.size) continue;
        const relativePath = relativeKey(posix.join(key, name));
        const hash = stat.size + ":" + stat.mtimeMs;
        const old = prior.get(relativePath);
        if (old?.hash === hash) { items.push(old); reused++; continue; }
        items.push({ hash, ...counters(), entry: { relativePath, displayName: posix.basename(relativePath),
          kind: "zip_file", fileCount: 1, sizeBytes: stat.size, sourceUpdatedAt: stat.mtime.toISOString() } });
      }
      continue;
    }

    check(key, "请将 SVN 根目录设置为工程的上级目录。");
    const relativePath = relativeKey(key);
    // 浅层指纹仅检查工程目录 mtime、直接子项名称及 .hcp 工程主文件，避免二扫对上万第一层文件逐一 lstat。
    hcpFiles.sort(compareCodePoint);
    const hcpMeta: (string | number)[] = [];
    for (const name of hcpFiles) {
      const stat = lstatSync(join(path, name));
      check(stat.isFile(), "扫描时文件已变化，请重试。");
      hcpMeta.push(name, stat.size, stat.mtimeMs);
    }
    const dirNames = dirs.map((dir) => dir.key).sort(compareCodePoint);
    const fileNames = [...files].sort(compareCodePoint);
    const hash = createHash("sha256")
      .update(JSON.stringify([info.mtimeMs, dirNames, fileNames, hcpMeta]))
      .digest("hex");

    const old = prior.get(relativePath);
    if (old?.hash === hash) {
      items.push(old);
      reused++;
      continue;
    }

    const totals: Project = { ...localSkips, key: relativePath, hash, fileCount: 0, sizeBytes: 0, latest: -Infinity };
    collectProject(path, key, totals, dirs, files);
    items.push({
      hash,
      skippedSymlinks: totals.skippedSymlinks,
      skippedIgnoredDirs: totals.skippedIgnoredDirs,
      entry: {
        relativePath,
        displayName: posix.basename(relativePath),
        kind: "hcp_dir",
        fileCount: totals.fileCount,
        sizeBytes: totals.sizeBytes,
        sourceUpdatedAt: new Date(totals.latest).toISOString(),
      },
    });
  }

  items.sort((a, b) => compareCodePoint(a.entry.relativePath, b.entry.relativePath));
  for (const item of items) {
    skips.skippedSymlinks += item.skippedSymlinks;
    skips.skippedIgnoredDirs += item.skippedIgnoredDirs;
  }
  return { entries: items.map((item) => item.entry), cache: { scope, items }, reused, ...skips,
    durationMs: Math.round(performance.now() - start) };
}
