import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { PublisherError } from "./errors.js";

const execFileAsync = promisify(execFile);

export interface SvnInfo {
  repositoryRootUrl: string;
  revision: string;
}

export interface SvnStatusEntry {
  /** 相对执行 svn 命令时的工作目录。 */
  path: string;
  /** svn status item 码，如 M、A、D、C、!、?、R。 */
  item: string;
  props: string;
  treeConflicted: boolean;
}

export interface SvnPort {
  info(workingCopy: string): Promise<SvnInfo>;
  status(workingCopy: string): Promise<SvnStatusEntry[]>;
}

const decodeXmlEntities = (value: string): string =>
  value
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&");

const extractAttribute = (tag: string, name: string): string | null => {
  const match = new RegExp(`${name}="([^"]*)"`, "u").exec(tag);
  return match === null || match[1] === undefined ? null : decodeXmlEntities(match[1]);
};

export const parseSvnInfoXml = (xml: string): SvnInfo => {
  const rootMatch = /<repository>\s*<root(?:\s[^>]*)?>([^<]*)<\/root>[\s\S]*?<\/repository>/u.exec(xml);
  const revisionMatch = /<entry(?:\s[^>]*)?revision="([^"]*)"/u.exec(xml);
  if (rootMatch === null || rootMatch[1] === undefined || revisionMatch === null || revisionMatch[1] === undefined) {
    throw new PublisherError("svn_info_parse_failed", "无法解析 svn info 输出，目标可能不是 SVN 工作副本。");
  }
  return { repositoryRootUrl: decodeXmlEntities(rootMatch[1].trim()), revision: revisionMatch[1] };
};

export const parseSvnStatusXml = (xml: string): SvnStatusEntry[] => {
  const entries: SvnStatusEntry[] = [];
  const entryPattern = /<entry\s+path="([^"]*)"[^>]*>([\s\S]*?)<\/entry>/gu;
  for (const match of xml.matchAll(entryPattern)) {
    const rawPath = match[1];
    const body = match[2];
    if (rawPath === undefined || body === undefined) continue;
    // svn 对版本化条目可能输出 <wc-status ...><commit .../></wc-status>，
    // 对未版本化条目输出自闭合 <wc-status .../>，两种形式都要接受。
    const wcMatch = /<wc-status\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/wc-status>)/u.exec(body);
    if (wcMatch === null || wcMatch[1] === undefined) continue;
    const attributes = wcMatch[1];
    const item = extractAttribute(attributes, "item") ?? "normal";
    const props = extractAttribute(attributes, "props") ?? "none";
    const treeConflicted = extractAttribute(attributes, "tree-conflicted") === "true";
    entries.push({ path: decodeXmlEntities(rawPath), item, props, treeConflicted });
  }
  return entries;
};

/** 任何工作副本改动都会阻止发布，由人工在 SVN 中处理后再执行。 */
export const assertWorkingCopyClean = (entries: readonly SvnStatusEntry[]): void => {
  const isCleanItem = (value: string): boolean => value === "none" || value === "normal";
  const blocking = entries.filter(
    (entry) => !isCleanItem(entry.item) || entry.treeConflicted || !isCleanItem(entry.props),
  );
  if (blocking.length === 0) return;
  const lines = blocking.map((entry) => {
    const reason = entry.treeConflicted
      ? "树冲突"
      : entry.item === "conflicted"
        ? "冲突"
        : entry.item === "missing"
          ? "缺失"
          : entry.item === "unversioned"
            ? "未版本化"
            : entry.item === "modified"
              ? "本地修改"
              : entry.item === "added"
                ? "本地新增未提交"
                : entry.item === "deleted"
                  ? "本地删除未提交"
                  : entry.item === "replaced"
                    ? "本地替换未提交"
                    : "属性或状态变更";
    return `  - ${entry.path}（${reason}）`;
  });
  throw new PublisherError(
    "working_copy_not_clean",
    `SVN 工作副本存在未处理条目，发布工具已停止，请先在 SVN 中处理：\n${lines.join("\n")}`,
  );
};

/** 探测 svn 命令行是否可用；不可用时发布工具降级为直接目录模式。 */
export const isSvnCommandAvailable = async (): Promise<boolean> => {
  try {
    await execFileAsync("svn", ["--version", "--quiet"], { maxBuffer: 1024 * 1024 });
    return true;
  } catch {
    return false;
  }
};

export class CliSvnPort implements SvnPort {
  private async runSvn(args: string[], workingCopy: string, maxBuffer: number): Promise<string> {
    try {
      const { stdout } = await execFileAsync("svn", args, { cwd: workingCopy, maxBuffer });
      return stdout;
    } catch (error) {
      throw new PublisherError(
        "svn_command_failed",
        `SVN 命令执行失败（svn ${args.join(" ")}）：${error instanceof Error ? error.message : "未知错误"}`,
      );
    }
  }

  async info(workingCopy: string): Promise<SvnInfo> {
    const stdout = await this.runSvn(["info", "--xml"], workingCopy, 4 * 1024 * 1024);
    return parseSvnInfoXml(stdout);
  }

  async status(workingCopy: string): Promise<SvnStatusEntry[]> {
    const stdout = await this.runSvn(["status", "--xml"], workingCopy, 16 * 1024 * 1024);
    return parseSvnStatusXml(stdout);
  }
}
