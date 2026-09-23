import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { basename, join, relative } from "node:path";

import { PublisherError } from "./errors.js";

export interface ScannedFile {
  /** 相对扫描根的 POSIX 风格路径。 */
  path: string;
  sizeBytes: number;
  sha256: string;
  sourceTime: string;
}

const WINDOWS_FORBIDDEN_SEGMENT = /[<>:"|?*]/u;

const validateRelativePath = (relativePath: string): string | null => {
  if (relativePath.length === 0 || relativePath.length > 1024) return "路径长度非法";
  const segments = relativePath.split("/");
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") return "路径包含越界片段";
    if (WINDOWS_FORBIDDEN_SEGMENT.test(segment)) return "路径包含 Windows 禁用字符";
    if (segment.endsWith(" ") || segment.endsWith(".")) return "路径片段以空格或点结尾";
    if ([...segment].some((ch) => {
      const code = ch.codePointAt(0);
      return code !== undefined && (code <= 31 || (code >= 127 && code <= 159));
    })) {
      return "路径包含控制字符";
    }
  }
  return null;
};

const hashFile = async (absolutePath: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(absolutePath);
    stream.on("error", reject);
    stream.on("data", (chunk: string | Buffer) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });

interface ScanFailure {
  path: string;
  reason: string;
}

export interface ScanResult {
  files: ScannedFile[];
  /** 因「第一版只发布 ZIP」而跳过的普通非 ZIP 文件数量。 */
  skippedNonZip: number;
}

/**
 * 完整扫描约定目录：拒绝符号链接逃逸，只接受规范相对路径下的 ZIP 文件
 * 并计算内容哈希；普通非 ZIP 文件不进入发布清单，仅计数提示。
 */
export const scanWorkingCopy = async (scanRoot: string): Promise<ScanResult> => {
  const rootStat = await lstat(scanRoot).catch(() => null);
  if (rootStat === null || !rootStat.isDirectory()) {
    throw new PublisherError("scan_root_missing", `扫描目录不存在或不是目录：${scanRoot}`);
  }

  const files: ScannedFile[] = [];
  const failures: ScanFailure[] = [];
  let skippedNonZip = 0;

  const walk = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = join(directory, entry.name);
      const relativePath = relative(scanRoot, absolutePath).split("\\").join("/");
      if (entry.isSymbolicLink()) {
        failures.push({ path: relativePath, reason: "符号链接不被允许" });
        continue;
      }
      if (entry.isDirectory()) {
        await walk(absolutePath);
        continue;
      }
      if (!entry.isFile()) {
        failures.push({ path: relativePath, reason: "只接受普通文件" });
        continue;
      }
      if (!/\.zip$/iu.test(entry.name)) {
        skippedNonZip += 1;
        continue;
      }
      const pathError = validateRelativePath(relativePath);
      if (pathError !== null) {
        failures.push({ path: relativePath, reason: pathError });
        continue;
      }
      const stat = await lstat(absolutePath);
      const sha256 = await hashFile(absolutePath);
      files.push({
        path: relativePath,
        sizeBytes: stat.size,
        sha256,
        sourceTime: stat.mtime.toISOString(),
      });
    }
  };

  await walk(scanRoot);

  if (failures.length > 0) {
    const lines = failures.map((failure) => `  - ${failure.path}（${failure.reason}）`);
    throw new PublisherError(
      "scan_rejected",
      `扫描发现不允许的内容，发布工具已停止：\n${lines.join("\n")}`,
      failures,
    );
  }

  files.sort((left, right) => left.path.localeCompare(right.path));
  return { files, skippedNonZip };
};

export const fileNameOf = (relativePath: string): string => basename(relativePath);
