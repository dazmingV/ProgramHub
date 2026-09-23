import { PublisherError } from "./errors.js";

export interface PublisherConfig {
  baseUrl: URL;
  repositoryId: string;
  svnWorkingCopy: string;
  /** 扫描根目录相对工作副本根的路径；空字符串表示整个工作副本。 */
  scanSubdir: string;
  credentialService: string;
  credentialAccount: string;
  /**
   * 直接目录模式的修订号（PROGRAM_HUB_SVN_REVISION）。未安装 svn 命令行时，
   * 工具无法自动读取工作副本修订号，由发布人从 SVN 客户端显示的版本号提供。
   */
  svnRevisionOverride?: string | undefined;
}

type Environment = Readonly<Record<string, string | undefined>>;

const required = (environment: Environment, name: string): string => {
  const value = environment[name]?.trim();
  if (!value) {
    throw new Error(`Missing required configuration: ${name}`);
  }
  return value;
};

const parseBaseUrl = (value: string): URL => {
  const url = new URL(value);
  const isLoopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    throw new Error("PROGRAM_HUB_BASE_URL must use HTTPS unless it targets localhost");
  }
  return url;
};

const normalizeScanSubdir = (value: string | undefined): string => {
  if (value === undefined) return "";
  const trimmed = value.trim().replace(/\\/gu, "/").replace(/^\/+|\/+$/gu, "");
  if (trimmed.length === 0 || trimmed === ".") return "";
  if (trimmed.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error("PROGRAM_HUB_SCAN_SUBDIR must be a relative path without parent segments");
  }
  return trimmed;
};

export const loadPublisherConfig = (environment: Environment): PublisherConfig => {
  const svnRevisionOverride = environment.PROGRAM_HUB_SVN_REVISION?.trim();
  if (svnRevisionOverride !== undefined && svnRevisionOverride !== "" && !/^\d+$/u.test(svnRevisionOverride)) {
    throw new Error("PROGRAM_HUB_SVN_REVISION must be a numeric SVN revision like 1234");
  }
  return {
    baseUrl: parseBaseUrl(required(environment, "PROGRAM_HUB_BASE_URL")),
    repositoryId: required(environment, "PROGRAM_HUB_REPOSITORY_ID"),
    svnWorkingCopy: required(environment, "PROGRAM_HUB_SVN_WORKING_COPY"),
    scanSubdir: normalizeScanSubdir(environment.PROGRAM_HUB_SCAN_SUBDIR),
    credentialService: required(environment, "PROGRAM_HUB_CREDENTIAL_SERVICE"),
    credentialAccount: required(environment, "PROGRAM_HUB_CREDENTIAL_ACCOUNT"),
    svnRevisionOverride: svnRevisionOverride === "" ? undefined : svnRevisionOverride,
  };
};

export const resolveScanRoot = (config: PublisherConfig): string => {
  const root = config.svnWorkingCopy.replace(/\\/gu, "/").replace(/\/+$/gu, "");
  const joined = config.scanSubdir.length === 0 ? root : `${root}/${config.scanSubdir}`;
  if (config.scanSubdir.length > 0 && !joined.startsWith(`${root}/`)) {
    throw new PublisherError("scan_root_escape", "扫描目录越出了 SVN 工作副本根目录。");
  }
  return joined;
};
