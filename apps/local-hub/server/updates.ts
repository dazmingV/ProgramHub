import { randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { lstat, open } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { basename, dirname, join, resolve } from "node:path";
import { existingRoot, inside, rootPath, safeTarget } from "./paths.js";
import { maxPackage, newer, parseManifest, unpackRelease, validateRelease, type Release } from "./release.js";
import { check, HubError, object, string } from "./validation.js";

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

export async function verifyUploadedRelease(req: IncomingMessage, current: Release, rollback = false) {
  const zip = await upload(req);
  const temp = mkdtempSync(join(tmpdir(), "program-hub-verify-"));
  try {
    const release = unpackRelease(zip, join(temp, "package"), current, "", rollback);
    return { verified: true, version: release.version, notes: release.notes };
  } catch (error) {
    if (error instanceof HubError) throw error;
    throw new HubError(400, "无法校验更新包，请检查 ZIP 内容。");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export type VersionEntry = { id: string; version: string; activatedAt: string };
export type VersionHistory = { current: string; versions: VersionEntry[] };

function versionId(value: unknown) {
  const id = string(value);
  check(id === "" || /^version-[a-f0-9-]{36}$/u.test(id), "版本目录无效。");
  return id;
}

export function readVersionHistory(home: string): VersionHistory {
  const path = join(home, "version-history.json");
  if (!existsSync(path)) return { current: "", versions: [] };
  const data = object(JSON.parse(readFileSync(path, "utf8")));
  check(Array.isArray(data.versions) && data.versions.length <= 100, "版本记录格式不正确。");
  const versions = data.versions.map((value) => {
    const entry = object(value);
    const activatedAt = string(entry.activatedAt);
    check(Number.isFinite(Date.parse(activatedAt)), "版本记录时间无效。");
    return { id: versionId(entry.id), activatedAt,
      version: validateRelease({ version: entry.version, notes: "", publicKey: "" }).version };
  });
  check(new Set(versions.map((entry) => entry.id)).size === versions.length, "版本记录目录重复。");
  return { current: versionId(data.current), versions };
}

function writeVersionHistory(home: string, history: VersionHistory) {
  const temp = join(home, "version-history-" + randomUUID() + ".tmp");
  writeFileSync(temp, JSON.stringify(history, null, 2) + "\n", { flag: "wx" });
  renameSync(temp, join(home, "version-history.json"));
}

export class Updates {
  readonly release: Release;
  readonly home: string;
  readonly id: string;
  private busy = false;
  constructor(home: string, app: string, readonly activate: (folder: string) => Promise<void>) {
    this.home = existingRoot(home);
    const appRoot = existingRoot(app);
    const container = dirname(appRoot);
    this.id = appRoot !== this.home && basename(appRoot) === "app" && dirname(container) === this.home
      ? versionId(basename(container)) : "";
    this.release = validateRelease(JSON.parse(readFileSync(safeTarget(appRoot, "release.json"), "utf8")));
  }

  private releaseAt(id: string) {
    const root = id ? existingRoot(safeTarget(this.home, id)) : this.home;
    const app = existsSync(join(root, "app", "release.json")) ? join(root, "app") : root;
    return validateRelease(JSON.parse(readFileSync(safeTarget(app, "release.json"), "utf8")));
  }

  started() {
    const history = readVersionHistory(this.home);
    const pointer = join(this.home, "active.txt");
    const previous = existsSync(pointer) ? versionId(readFileSync(pointer, "utf8").trim()) : "";
    const now = new Date().toISOString();
    if (previous !== this.id && !history.versions.some((entry) => entry.id === previous)) {
      history.versions.push({ id: previous, version: this.releaseAt(previous).version, activatedAt: now });
    }
    const current = history.versions.find((entry) => entry.id === this.id);
    if (current) {
      check(current.version === this.release.version, "版本记录与运行版本不一致。");
      if (history.current !== this.id) current.activatedAt = now;
    } else history.versions.push({ id: this.id, version: this.release.version, activatedAt: now });
    history.current = this.id;
    writeVersionHistory(this.home, history);
  }

  private source() {
    const config = safeTarget(this.home, "更新目录.txt");
    const path = readFileSync(config, "utf8").trim();
    check(!/[\r\n]/u.test(path), "更新目录只能填写一行绝对路径。");
    return path ? rootPath(path) : "";
  }

  async status() {
    const history = readVersionHistory(this.home);
    const folder = this.source();
    if (!folder) return { configured: false, history, notes: this.release.notes };
    const data = await readSource(folder, "latest.json", 16384, 4000);
    const info = parseManifest(JSON.parse(data.toString()), this.release.publicKey);
    const latest = newer(info.version, this.release.version) ? { version: info.version, notes: info.notes } : null;
    return { configured: true, latest, history, notes: this.release.notes };
  }

  async rollback(value: unknown, svn: string) {
    if (this.busy) throw new HubError(409, "正在处理版本切换，请稍候。");
    this.busy = true;
    let created = "";
    try {
      checkDestination(this.home, svn);
      const input = object(value);
      check(input.confirm === true, "请确认回退版本。");
      const id = versionId(input.id);
      check(id !== this.id, "该版本已经在运行。");
      const target = readVersionHistory(this.home).versions.find((entry) => entry.id === id);
      check(target, "历史版本不存在或已被清理。");
      const release = this.releaseAt(id);
      check(release.version === target.version, "历史版本文件与记录不一致。");
      check(!this.release.publicKey || release.publicKey === this.release.publicKey,
        "不能回退到未签名或其他发布者的版本。");
      let activationId = id;
      if (!id) {
        // 首包启动器可能仍是旧版，不能把空目录 ID 当作切换请求。复制为独立版本即可兼容。
        activationId = "version-" + randomUUID();
        created = activationId;
        const destination = join(this.home, activationId);
        mkdirSync(destination);
        for (const name of ["app", "runtime", "licenses"]) {
          const source = join(this.home, name);
          if (existsSync(source)) cpSync(source, join(destination, name), { recursive: true, force: false, errorOnExist: true });
        }
        check(this.releaseAt(activationId).version === target.version, "首包回退副本不完整。");
      }
      const previousHistory = readVersionHistory(this.home);
      const nextHistory = { current: activationId, versions: [...previousHistory.versions] };
      if (!nextHistory.versions.some((entry) => entry.id === activationId)) {
        nextHistory.versions.push({ id: activationId, version: target.version, activatedAt: new Date().toISOString() });
      }
      writeVersionHistory(this.home, nextHistory);
      try { await this.activate(activationId); }
      catch (error) {
        writeVersionHistory(this.home, previousHistory);
        throw error;
      }
      return { version: target.version, rollback: true };
    } catch (error) {
      this.busy = false;
      if (created) rmSync(join(this.home, created), { recursive: true, force: true });
      if (error instanceof HubError) throw error;
      throw new HubError(400, "无法回退，请检查历史版本目录是否完整。");
    }
  }

  async apply(req: IncomingMessage, svn: string) {
    if (this.busy) throw new HubError(409, "正在处理升级包，请稍候。");
    this.busy = true;
    try {
      checkDestination(this.home, svn);
      const checksum = String(req.headers["x-package-hash"] ?? "").trim().toLowerCase();
      const version = req.headers["x-package-version"];
      let zip: Buffer;
      let expected = checksum;
      if (version) {
        const folder = this.source();
        check(folder, "未配置更新目录。");
        const info = parseManifest(JSON.parse((await readSource(folder, "latest.json", 16384, 4000)).toString()), this.release.publicKey);
        check(info.version === version && newer(info.version, this.release.version), "更新版本已变化，请重新检查。");
        if (!this.release.publicKey) expected = info.sha256;
        else if (checksum) check(checksum === info.sha256, "校验码与发布者提供的值不一致。");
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
