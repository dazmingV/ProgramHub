import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { lstat, open } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { dirname, join, resolve } from "node:path";
import { existingRoot, inside, rootPath, safeTarget } from "./paths.js";
import { maxPackage, newer, parseManifest, unpackRelease, validateRelease, type Release } from "./release.js";
import { check, HubError } from "./validation.js";

export function checkDestination(path: string, svn: string) {
  for (let p = resolve(path); ; p = dirname(p)) {
    check(!lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink(), "升级目录禁止使用链接。");
    check(!lstatSync(join(p, ".svn"), { throwIfNoEntry: false }), "禁止在 SVN 工作副本内升级。");
    if (dirname(p) === p) break;
  }
  if (svn) check(!inside(svn, path) && resolve(svn).toLowerCase() !== resolve(path).toLowerCase(),
    "请将程序和数据库放在 SVN 目录以外。");
}

async function readSource(folder: string, name: string, limit: number, timeout: number) {
  const path = resolve(folder, name);
  check(inside(folder, path), "更新文件路径无效。");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  async function load() {
    for (let p = path; ; p = dirname(p)) {
      const stat = await lstat(p);
      check(!stat.isSymbolicLink() && (p !== path || (stat.isFile() && stat.size <= limit)), "更新文件无效。");
      if (dirname(p) === p) break;
    }
    const file = await open(path, "r");
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of file.createReadStream({ autoClose: false, signal: controller.signal })) {
        bytes += chunk.length;
        check(bytes <= limit, "更新文件过大。");
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } finally { await file.close(); }
  }
  try {
    return await Promise.race([load(), new Promise<never>((_, reject) =>
      controller.signal.addEventListener("abort", () => reject(new Error()), { once: true }))]);
  } catch {
    throw new HubError(400, "无法读取更新目录，请检查网络和目录权限，或选择本地升级包。");
  } finally { clearTimeout(timer); }
}

async function upload(req: IncomingMessage) {
  check(req.headers["content-type"] === "application/octet-stream", "请选择程序中心 ZIP 包。");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxPackage) {
      req.resume();
      throw new HubError(400, "升级包不能超过 128 MB。");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export class Updates {
  readonly release: Release;
  readonly home: string;
  private busy = false;
  constructor(home: string, app: string, readonly activate: (folder: string) => Promise<void>) {
    this.home = existingRoot(home);
    this.release = validateRelease(JSON.parse(readFileSync(safeTarget(existingRoot(app), "release.json"), "utf8")));
  }

  private source() {
    const config = safeTarget(this.home, "更新目录.txt");
    const path = readFileSync(config, "utf8").trim();
    check(!/[\r\n]/u.test(path), "更新目录只能填写一行绝对路径。");
    return path ? rootPath(path) : "";
  }

  async status() {
    const folder = this.source();
    if (!folder) return { configured: false };
    const data = await readSource(folder, "latest.json", 16384, 4000);
    const info = parseManifest(JSON.parse(data.toString()), this.release.publicKey);
    const latest = newer(info.version, this.release.version) ? { version: info.version, notes: info.notes } : null;
    return { configured: true, latest };
  }

  async apply(req: IncomingMessage, svn: string) {
    if (this.busy) throw new HubError(409, "正在处理升级包，请稍候。");
    this.busy = true;
    try {
      checkDestination(this.home, svn);
      const checksum = String(req.headers["x-package-hash"] ?? "").trim().toLowerCase();
      if (!this.release.publicKey) check(/^[a-f0-9]{64}$/u.test(checksum), "请输入发布者单独提供的 SHA-256。");
      const version = req.headers["x-package-version"];
      let zip: Buffer;
      let expected = checksum;
      if (version) {
        const folder = this.source();
        check(folder, "未配置更新目录。");
        const info = parseManifest(JSON.parse((await readSource(folder, "latest.json", 16384, 4000)).toString()), this.release.publicKey);
        check(info.version === version && newer(info.version, this.release.version), "更新版本已变化，请重新检查。");
        if (!this.release.publicKey) check(checksum === info.sha256, "校验码与发布者提供的值不一致。");
        expected = info.sha256;
        zip = await readSource(folder, "ProgramHub-v" + info.version + "-Windows-x64.zip", maxPackage, 90000);
      } else zip = await upload(req);
      const next = "version-" + randomUUID();
      const release = unpackRelease(zip, join(this.home, next), this.release, expected);
      check(!version || version === release.version, "清单与包内版本不一致。");
      await this.activate(next);
      return { version: release.version };
    } catch (error) {
      this.busy = false;
      if (error instanceof HubError) throw error;
      throw new HubError(400, "无法准备更新，请检查 ZIP 内容和本地目录写入权限。");
    }
  }
}
