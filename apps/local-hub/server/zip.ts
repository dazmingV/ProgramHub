import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, readFileSync, readdirSync, writeSync } from "node:fs";
import { basename, join, matchesGlob, posix } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { compareCodePoint } from "@program-hub/core";
import { check, relativeKey } from "./validation.js";

type Filter = (relativePath: string) => boolean;

export function cleanFilter(patterns: readonly string[]): Filter {
  const rules = patterns.map((s) => s.replaceAll("\\", "/").toLowerCase().replace(/^\*\*\//u, ""));
  return (path) => {
    const key = path.toLowerCase();
    const parts = key.split("/");
    return !rules.some((rule) => {
      if (rule.endsWith("/**") && !rule.slice(0, -3).includes("/")) {
        return parts.slice(0, -1).includes(rule.slice(0, -3));
      }
      if (!rule.includes("/")) return matchesGlob("x" + posix.basename(key), "x" + rule);
      return matchesGlob(key, rule) || matchesGlob(key, "**/" + rule);
    });
  };
}

function dosTime(date: Date): number {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  return ((year - 1980) << 25 | (date.getMonth() + 1) << 21 | date.getDate() << 16 |
    date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1) >>> 0;
}

// 逐文件压缩并立即写出，内存只保留当前文件与中央目录。超过 ZIP32 上限时拒绝产出截断包。
export function writeZip(fd: number, directory: string, include: Filter = () => true) {
  const central: Buffer[] = [];
  const names = new Set<string>();
  let offset = 0;
  const before = { fileCount: 0, sizeBytes: 0 };
  const after = { fileCount: 0, sizeBytes: 0 };
  const emit = (data: Buffer) => {
    check(offset + data.length < 0xffffffff, "压缩包超过 ZIP32 大小限制。");
    for (let at = 0; at < data.length;) at += writeSync(fd, data, at, data.length - at);
    offset += data.length;
  };

  function append(path: string, date: Date, raw: Buffer) {
    const name = Buffer.from(path, "utf8");
    check(name.length <= 65535 && central.length < 65534, "文件名或条目数超过 ZIP32 限制。");
    check(!names.has(path), "压缩包内存在重复路径。");
    names.add(path);
    const directoryEntry = path.endsWith("/");
    const store = directoryEntry || /\.(zip|png|jpg|pdf|rar|7z)$/iu.test(path);
    const data = store ? raw : deflateRawSync(raw, { level: 1 });
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(dosTime(date), 10);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50);
    // 标识 Unix 来源，避免旧版解压工具按 DOS 代码页二次转码。
    header.writeUInt16LE(0x0314, 4);
    local.copy(header, 6, 4);
    header.writeUInt32LE(((directoryEntry ? 0o40755 : 0o100644) << 16 | (directoryEntry ? 16 : 0)) >>> 0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([header, name]));
    emit(local);
    emit(name);
    emit(data);
  }

  const top = relativeKey(basename(directory));
  function visit(dir: string, prefix: string, allowed = true) {
    const children = readdirSync(dir).sort(compareCodePoint);
    for (const child of children) {
      if (/^\.(svn|git)$/iu.test(child)) continue;
      check(!child.includes("\\"), "文件名包含跨平台路径分隔符。");
      const key = relativeKey(posix.join(prefix, child));
      const path = join(dir, child);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        const keep = allowed && include(key + "/");
        if (keep) append(top + "/" + key + "/", stat.mtime, Buffer.alloc(0));
        visit(path, key, keep);
      } else if (stat.isFile()) {
        before.fileCount++;
        before.sizeBytes += stat.size;
        if (!allowed || !include(key)) continue;
        check(stat.size < 0xffffffff, "单文件超过 ZIP32 限制。");
        const file = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        try {
          const actual = fstatSync(file);
          check(actual.isFile() && actual.ino === stat.ino && actual.dev === stat.dev, "打包时源文件已变化。");
          const raw = readFileSync(file);
          append(top + "/" + key, stat.mtime, raw);
          after.fileCount++;
          after.sizeBytes += raw.length;
        } finally {
          closeSync(file);
        }
      }
    }
  }
  visit(directory, "");
  check(after.fileCount, "没有可打包的文件。");
  const start = offset;
  for (const entry of central) emit(entry);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(offset - start, 12);
  end.writeUInt32LE(start, 16);
  emit(end);
  return { before, after, archiveBytes: offset };
}

export function copyZip(fd: number, path: string, ino: number, dev: number) {
  const input = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    const stat = fstatSync(input);
    check(stat.isFile() && stat.ino === ino && stat.dev === dev, "复制时源文件已变化。");
    const sizeBytes = stat.size;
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
