import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { PublisherError } from "./errors.js";

const execFileAsync = promisify(execFile);

export interface CredentialProvider {
  resolveToken(service: string, account: string): Promise<string>;
}

type Environment = Readonly<Record<string, string | undefined>>;

/** 本地开发与自动化环境：仅内存环境变量，不读写磁盘配置。 */
export class EnvCredentialProvider implements CredentialProvider {
  constructor(private readonly environment: Environment) {}

  async resolveToken(): Promise<string> {
    const token = this.environment.PROGRAM_HUB_PUBLISH_TOKEN?.trim();
    if (!token) {
      throw new PublisherError(
        "credential_missing",
        "未找到发布凭据：请设置环境变量 PROGRAM_HUB_PUBLISH_TOKEN，或写入操作系统凭据存储。",
      );
    }
    return token;
  }
}

/** macOS：优先钥匙串；钥匙串未配置时回退到环境变量（与 Windows 行为一致）。 */
export class MacKeychainCredentialProvider implements CredentialProvider {
  constructor(private readonly environment: Environment = process.env) {}

  async resolveToken(service: string, account: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync("security", [
        "find-generic-password",
        "-s",
        service,
        "-a",
        account,
        "-w",
      ]);
      const token = stdout.trim();
      if (!token) throw new Error("empty token");
      return token;
    } catch {
      const fallback = this.environment.PROGRAM_HUB_PUBLISH_TOKEN?.trim();
      if (fallback) return fallback;
      throw new PublisherError(
        "credential_missing",
        `钥匙串中没有找到 ${service}/${account} 的发布凭据，请先存储：security add-generic-password -s ${service} -a ${account} -w '<token>'，或设置环境变量 PROGRAM_HUB_PUBLISH_TOKEN。`,
      );
    }
  }
}

/**
 * Windows：优先 Windows 凭据管理器（PowerShell SecretManagement）。
 * 办公电脑交付时（G6）按 publish-operations 手册配置；当前未安装
 * SecretManagement 时给出明确指引，不回退到明文文件。
 */
export class WindowsCredentialProvider implements CredentialProvider {
  async resolveToken(service: string, account: string): Promise<string> {
    const script =
      `(Get-Secret -Name '${account}' -Vault '${service}' -AsPlainText)` +
      ` ?? [Environment]::GetEnvironmentVariable('PROGRAM_HUB_PUBLISH_TOKEN')`;
    try {
      const { stdout } = await execFileAsync("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        script,
      ]);
      const token = stdout.trim();
      if (!token) throw new Error("empty token");
      return token;
    } catch {
      throw new PublisherError(
        "credential_missing",
        `Windows 凭据管理器中未找到 ${service}/${account} 的发布凭据，请按发布操作手册配置 SecretManagement 或环境变量 PROGRAM_HUB_PUBLISH_TOKEN。`,
      );
    }
  }
}

export const resolveCredentialProvider = (platform: NodeJS.Platform): CredentialProvider => {
  switch (platform) {
    case "darwin":
      return new MacKeychainCredentialProvider();
    case "win32":
      return new WindowsCredentialProvider();
    default:
      return new EnvCredentialProvider(process.env);
  }
};
