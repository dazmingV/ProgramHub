import { lstatSync, realpathSync } from "node:fs";
import { dirname, posix, resolve, sep, win32 } from "node:path";
import { check, HubError, relativeKey, string } from "./validation.js";

export const rootPath = (value: unknown, platform: NodeJS.Platform = process.platform): string => {
  const root = string(value);
  const pathApi = platform === "win32" ? win32 : posix;
  check(pathApi.isAbsolute(root) && !root.split(/[\\/]/u).includes(".."), "请配置有效的本地绝对目录。");
  return pathApi.resolve(root);
};

export function existingRoot(value: string): string {
  const root = rootPath(value);
  for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
    check(!lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink(), "根目录路径中禁止符号链接。");
  }
  const stat = lstatSync(root, { throwIfNoEntry: false });
  if (!stat) throw new HubError(404, "配置的目录不存在。");
  check(stat.isDirectory() && !stat.isSymbolicLink(), "根目录必须为真实目录。");
  return realpathSync(root);
}

export function inside(root: string, target: string): boolean {
  const key = (path: string) => process.platform === "linux" ? path : path.normalize("NFC").toLowerCase();
  const prefix = root.endsWith(sep) ? root : root + sep;
  return key(target).startsWith(key(prefix)) && key(target) !== key(root);
}

export function safeTarget(root: string, relative: string, missingMessage = "程序路径不存在，请重新扫描。"): string {
  const key = relativeKey(relative);
  const target = resolve(root, key);
  check(inside(root, target), "目标超出目录范围。");
  let path = root;
  for (const part of key.split("/")) {
    check(!/^\.(svn|git)$/iu.test(part), "禁止访问版本管理目录。");
    path = resolve(path, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) throw new HubError(404, missingMessage);
    check(!stat.isSymbolicLink(), "禁止通过符号链接访问文件。");
  }
  const actual = realpathSync(target);
  check(inside(root, actual), "真实路径超出目录范围。");
  return actual;
}
