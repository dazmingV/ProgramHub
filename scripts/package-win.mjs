import { Buffer } from "node:buffer";
import console from "node:console";
import { createHash, createPublicKey, sign } from "node:crypto";
import process from "node:process";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { writeZip } from "../apps/local-hub/dist/server/zip.js";
import { manifestMessage, validateRelease, unpackRelease } from "../apps/local-hub/dist/server/release.js";

const root = resolve(import.meta.dirname, "..");
const output = join(root, "dist/windows");
const metadata = JSON.parse(readFileSync(join(import.meta.dirname, "windows-release.json"), "utf8"));
const keyPath = join(homedir(), ".program-hub/release/signing.pem");
const key = existsSync(keyPath) ? readFileSync(keyPath) : null;
if (key && createPublicKey(key).asymmetricKeyType !== "ed25519") throw new Error("需要 Ed25519 发布签名密钥。");
const publicKey = key ? createPublicKey(key).export({ type: "spki", format: "pem" }) : "";
const release = validateRelease({ ...metadata, publicKey });
const name = "ProgramHub-v" + release.version + "-Windows-x64.zip";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const runtime = "v24.24.0";
async function official(file, url, digest) {
  const cache = process.env.PROGRAM_HUB_RUNTIME_DIR;
  let data;
  if (cache) data = readFileSync(join(cache, file));
  else {
    const response = await globalThis.fetch(url, { signal: globalThis.AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error("下载失败 " + response.status + " " + file);
    data = Buffer.from(await response.arrayBuffer());
  }
  if (hash(data) !== digest) throw new Error("官方文件校验不匹配 " + file);
  return data;
}

mkdirSync(join(root, ".tmp"), { recursive: true });
const temp = mkdtempSync(join(root, ".tmp/package-win-"));
const base = join(temp, "ProgramHub");
function write(path, bytes) {
  const target = join(base, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes, { flag: "wx" });
}
function include(src, dest) {
  write(dest, readFileSync(join(root, src)));
}
try {
  write("runtime/node.exe", await official("node.exe", "https://nodejs.org/dist/" + runtime + "/win-x64/node.exe",
    "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e"));
  write("licenses/node.txt", await official("LICENSE", "https://raw.githubusercontent.com/nodejs/node/" + runtime + "/LICENSE",
    "0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b"));
  for (const lib of ["react", "react-dom", "scheduler"]) include("node_modules/" + lib + "/LICENSE", "licenses/" + lib + ".txt");
  // 只复制运行文件。不得直接复制工作区、node_modules 链接或历史构建残留。
  write("app/package.json", JSON.stringify({ type: "module" }));
  write("app/release.json", JSON.stringify(release));
  const core = "app/node_modules/@program-hub/core/";
  write(core + "package.json", JSON.stringify({ name: "@program-hub/core", type: "module", exports: "./index.js" }));
  for (const file of ["extractor", "index", "matcher", "normalize", "seed", "types"])
    include("packages/core/dist/" + file + ".js", core + file + ".js");
  for (const file of ["app", "background", "daemon", "db", "directory-dialog", "exporter", "index-cache", "index", "launcher", "paths", "release", "repository",
    "scanner", "snapshot", "updates", "validation", "zip-worker", "zip"])
    include("apps/local-hub/dist/server/" + file + ".js", "app/server/" + file + ".js");
  const client = "apps/local-hub/dist/client/";
  include(client + "index.html", "app/client/index.html");
  for (const file of readdirSync(join(root, client, "assets"))) {
    if (!/^[\w-]+\.(js|css)$/u.test(file)) throw new Error("意外的前端产物 " + file);
    include(client + "assets/" + file, "app/client/assets/" + file);
  }
  write("启动程序中心.bat", ['@echo off','chcp 65001 >nul','setlocal DisableDelayedExpansion','cd /d "%~dp0" || exit /b 1',
    'set "NODE_OPTIONS="','set "NODE_PATH="','"runtime\\node.exe" "app\\server\\background.js" "app\\server\\launcher.js"','if errorlevel 1 pause',''].join("\r\n"));
  write("更新目录.txt", "");
  write("使用说明.txt", "\ufeff" + readFileSync(join(root, "docs/windows-quickstart.txt"), "utf8").replace(/\r?\n/gu,"\r\n"));
  // ZIP 使用本机时间。同一份产物重打时固定时间，避免校验码随打包时间变化。
  const stamp = new Date(2000, 0, 1);
  for (const path of readdirSync(base, { recursive: true })) utimesSync(join(base, path), stamp, stamp);
  const file = join(temp, name);
  const fd = openSync(file, "wx");
  try { writeZip(fd, base); } finally { closeSync(fd); }
  let zip = readFileSync(file);
  if (key) {
    const signature = sign(null, zip, key).toString("base64");
    zip.writeUInt16LE(signature.length, zip.length - 2);
    zip = Buffer.concat([zip, Buffer.from(signature)]);
    writeFileSync(file, zip);
  }
  const info = { version: release.version, notes: release.notes, sha256: hash(zip) };
  const signature = key ? sign(null, manifestMessage(info), key).toString("base64") : "";
  unpackRelease(zip, join(temp, "verify"), { ...release, version: "0.0.0" }, info.sha256);
  mkdirSync(output, { recursive: true });
  copyFileSync(file, join(output, name));
  writeFileSync(join(output, name + ".sha256"), info.sha256 + "  " + name + "\n");
  writeFileSync(join(temp, "latest.json"), JSON.stringify({ ...info, signature }, null, 2) + "\n");
  renameSync(join(temp, "latest.json"), join(output, "latest.json"));
  console.log(join(output, name), zip.length, "bytes", key ? "已签名" : "校验码模式");
  console.log("SHA-256", info.sha256);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
