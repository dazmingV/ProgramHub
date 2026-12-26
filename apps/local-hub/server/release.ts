import { createHash, verify } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { inside } from "./paths.js";
import { check, object, string } from "./validation.js";

export type Release = { version: string; notes: string; publicKey: string };
export type Manifest = { version: string; notes: string; sha256: string };
export const maxPackage = 128 * 1024 * 1024;

function validateInfo(value: Record<string, unknown>) {
  const version = string(value.version);
  const notes = string(value.notes);
  check(/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/u.test(version) && notes.length <= 2000,
    "更新版本或说明格式不正确。");
  return { version, notes };
}

export function validateRelease(value: unknown): Release {
  const data = object(value);
  return { ...validateInfo(data), publicKey: string(data.publicKey) };
}

export function newer(version: string, current: string) {
  const parts = current.split(".").map(Number);
  for (const [i, part] of version.split(".").entries()) {
    const diff = Number(part) - parts[i]!;
    if (diff) return diff > 0;
  }
  return false;
}

export function changelogNotes(markdown: string, version: string) {
  const lines = markdown.split(/\r?\n/u);
  const heading = "## v" + version;
  const start = lines.findIndex((line) => line === heading || (line.startsWith(heading) && /\s/u.test(line[heading.length] ?? "")));
  if (start < 0) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i]!.startsWith("## ")) { end = i; break; }
  }
  return lines.slice(start + 1, end).join("\n").trim();
}

export function manifestMessage(info: Manifest) {
  return Buffer.from(JSON.stringify(["ProgramHub-windows-x64", info.version, info.notes, info.sha256]));
}

export function parseManifest(value: unknown, key: string): Manifest {
  const data = object(value);
  const info = { ...validateInfo(data), sha256: string(data.sha256) };
  check(/^[a-f0-9]{64}$/u.test(info.sha256), "发布清单缺少有效的校验码。");
  if (key) check(verify(null, manifestMessage(info), key, Buffer.from(string(data.signature), "base64")),
    "更新说明签名无效。");
  return info;
}

// 发布器只生成无扩展字段的 ZIP32。只读取已验证字节中的本地文件头，不调用系统解压命令。
export function unpackRelease(zip: Buffer, target: string, current: Release, expected: string, rollback = false) {
  check(zip.length <= maxPackage, "升级包不能超过 128 MB。");
  check(zip.length >= 22, "不是有效的 ZIP 升级包。");
  if (expected) {
    check(/^[a-f0-9]{64}$/u.test(expected) && createHash("sha256").update(zip).digest("hex") === expected,
      "升级包校验码不匹配。");
  }
  const signed = zip.length >= 110 && zip.readUInt32LE(zip.length - 110) === 0x06054b50 &&
    zip.readUInt16LE(zip.length - 90) === 88;
  if (current.publicKey) {
    check(signed, "缺少升级包签名。");
    const body = Buffer.from(zip.subarray(0, -88));
    body.writeUInt16LE(0, body.length - 2);
    const signature = zip.toString("latin1", body.length);
    check(/^[A-Za-z0-9+/]{86}==$/u.test(signature) &&
      verify(null, body, current.publicKey, Buffer.from(signature, "base64")),
      "升级包签名无效。");
  }
  const end = zip.length - (signed ? 110 : 22);
  check(zip.readUInt32LE(end) === 0x06054b50, "升级包格式错误。");
  const limit = zip.readUInt32LE(end + 16);
  check(limit + zip.readUInt32LE(end + 12) === end, "升级包不完整。");
  const files = new Map<string, Buffer>();
  const seen = new Set<string>();
  let total = 0;
  for (let at = 0; at < limit;) {
    check(at + 30 <= limit && zip.readUInt32LE(at) === 0x04034b50 && zip.readUInt16LE(at + 6) === 0x0800 &&
      zip.readUInt16LE(at + 28) === 0, "不支持的升级包格式。");
    const method = zip.readUInt16LE(at + 8);
    const size = zip.readUInt32LE(at + 22);
    const start = at + 30 + zip.readUInt16LE(at + 26);
    const next = start + zip.readUInt32LE(at + 18);
    total += size;
    check(next <= limit && total <= 256 * 1024 * 1024 && seen.size < 1000, "升级包内容超限。");
    const path = zip.toString("utf8", at + 30, start);
    check(path.startsWith("ProgramHub/") && !seen.has(path.toLowerCase()), "升级包路径重复或无效。");
    seen.add(path.toLowerCase());
    const name = path.slice("ProgramHub/".length);
    check(!name.includes("\\") && !name.split("/").some((part) =>
      part === ".." || part === "." || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part)), "升级包包含非法路径。");
    const data = zip.subarray(start, next);
    const checksum = zip.readUInt32LE(at + 14);
    at = next;
    if (name.endsWith("/") && !size) continue;
    // 应用以外的启动脚本、说明书和更新源设置始终由首包提供，禁止更新包覆盖。
    if (["启动程序中心.bat", "更新目录.txt", "使用说明.txt"].includes(name)) continue;
    check(/^(?:runtime\/node\.exe|licenses\/[a-z-]+\.txt|app\/(?:release\.json|package\.json|client\/index\.html|client\/assets\/[\w-]+\.(?:css|js)|server\/[\w-]+\.js|node_modules\/@program-hub\/core\/[\w-]+\.(?:js|json)))$/u.test(name) &&
      inside(target, resolve(target, name)), "升级包包含非法路径。");
    check(method === 0 || method === 8, "不支持的压缩方法。");
    const raw = method === 0 ? data : inflateRawSync(data, { maxOutputLength: size || 1 });
    check(raw.length === size && crc32(raw) === checksum, "升级包文件损坏。");
    files.set(name, raw);
  }
  check(seen.size === zip.readUInt16LE(end + 10), "升级包目录不完整。");
  for (const name of ["runtime/node.exe", "app/package.json", "app/release.json", "app/server/index.js",
    "app/server/zip-worker.js", "app/client/index.html", "app/node_modules/@program-hub/core/index.js"]) {
    check(files.get(name)?.length, "升级包缺少必要文件。");
  }
  const release = validateRelease(JSON.parse(files.get("app/release.json")!.toString()));
  check(!current.publicKey || release.publicKey === current.publicKey, "升级包发布者不匹配。");
  check(rollback ? newer(current.version, release.version) : newer(release.version, current.version),
    rollback ? "请选择版本号低于当前版本的回退包。" : "请选择比当前版本更新的安装包。");
  const html = files.get("app/client/index.html")!.toString();
  const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[\w.-]+)"/gu)];
  check(assets.length > 0 && assets.every((m) => files.has("app/client/" + m[1])), "前端资源不完整。");
  mkdirSync(target);
  for (const [path, bytes] of files) {
    const dest = resolve(target, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes, { flag: "wx" });
  }
  return release;
}
