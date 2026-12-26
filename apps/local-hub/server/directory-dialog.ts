import { execFile, type ExecFileOptions } from "node:child_process";
import { promisify } from "node:util";

import { rootPath } from "./paths.js";
import { HubError, oneOf } from "./validation.js";

export type DirectoryPurpose = "svn" | "export";
export type DirectoryChoice = { path: string | null };
type Run = (command: string, args: string[], options: ExecFileOptions) => Promise<{ stdout: string }>;

const exec: Run = promisify(execFile);
const titles: Readonly<Record<DirectoryPurpose, string>> = {
  svn: "选择 SVN 根目录",
  export: "选择导出目录",
};

function windowsScript(title: string): string {
  return `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = '${title}'
$dialog.ShowNewFolderButton = $true
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.StartPosition = 'CenterScreen'
$owner.Width = 1
$owner.Height = 1
$owner.FormBorderStyle = 'None'
$owner.Opacity = 0
$owner.Show()
try {
  $owner.Activate()
  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Write($dialog.SelectedPath)
  }
} finally {
  $dialog.Dispose()
  $owner.Dispose()
}`;
}

function macScript(title: string): string {
  return `try
  set chosenFolder to choose folder with prompt "${title}"
  return POSIX path of chosenFolder
on error number -128
  return ""
end try`;
}

/** 调用操作系统原生目录选择器；用户取消时返回 null，保留前端原值。 */
export async function chooseDirectory(
  value: unknown,
  platform: NodeJS.Platform = process.platform,
  run: Run = exec,
): Promise<DirectoryChoice> {
  const purpose = oneOf(value, ["svn", "export"] as const);
  const title = titles[purpose];
  try {
    if (platform === "win32") {
      const { stdout } = await run("powershell.exe", [
        "-NoLogo", "-NoProfile", "-STA", "-Command", windowsScript(title),
      ], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 });
      const selected = stdout.replace(/[\r\n]+$/gu, "");
      return { path: selected ? rootPath(selected, platform) : null };
    }
    if (platform === "darwin") {
      const { stdout } = await run("osascript", ["-e", macScript(title)], {
        encoding: "utf8", maxBuffer: 64 * 1024,
      });
      const selected = stdout.replace(/[\r\n]+$/gu, "");
      return { path: selected ? rootPath(selected, platform) : null };
    }
  } catch (error) {
    if (error instanceof HubError) throw error;
    throw new HubError(500, "无法打开系统目录选择窗口。");
  }
  throw new HubError(400, "仅支持在 macOS 或 Windows 上选择目录。");
}
