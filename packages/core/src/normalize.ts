export const MAX_SERIAL_NUMBER_LENGTH = 128;

/** 确定性码点排序，保证 Mac 与 Windows 在中英文混合路径下顺序一致。 */
export const compareCodePoint = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

/**
 * 将相对 SVN 根目录的路径归一化为跨平台唯一键：
 * 统一使用 `/` 分隔、执行 Unicode NFC 规范化、去除前导 `./` 与首尾斜杠，并拒绝越界路径。
 */
export const normalizeRelativePath = (rawPath: string): string => {
  if (rawPath.includes("\u0000")) {
    throw new Error("相对路径包含非法空字节。");
  }
  const normalized = rawPath
    .normalize("NFC")
    .replace(/\\/gu, "/")
    .replace(/^\.\/+/u, "")
    .replace(/^\/+|\/+$/gu, "")
    .replace(/\/{2,}/gu, "/");

  if (normalized.length === 0) {
    throw new Error("相对路径不能为空。");
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    throw new Error(`相对路径包含非法跳转段：${rawPath}`);
  }
  return normalized;
};

/** 校验并清理可选设备 SN；空字符串按未填写返回 null。 */
export const normalizeSerialNumber = (raw: string | null | undefined): string | null => {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.normalize("NFC").trim();
  if (trimmed.length === 0) return null;

  for (const char of trimmed) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      throw new Error("设备 SN 不能包含控制字符。");
    }
  }
  if ([...trimmed].length > MAX_SERIAL_NUMBER_LENGTH) {
    throw new Error(`设备 SN 长度不能超过 ${MAX_SERIAL_NUMBER_LENGTH} 个字符。`);
  }
  return trimmed;
};

/** 去重并按确定性码点排序字符串集合。 */
export const uniqueSorted = (values: readonly string[]): string[] =>
  [...new Set(values.map((item) => item.trim()).filter(Boolean))].sort(compareCodePoint);
