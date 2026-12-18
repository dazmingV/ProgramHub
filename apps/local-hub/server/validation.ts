import { normalizeRelativePath, normalizeSerialNumber } from "@program-hub/core";

export class HubError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 500, message: string) {
    super(message);
  }
}

export function check(ok: unknown, message = "请求参数不合法。"): asserts ok {
  if (!ok) throw new HubError(400, message);
}

export function object(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value), "需要 JSON 对象。");
  return value as Record<string, unknown>;
}

export function string(value: unknown): string {
  check(typeof value === "string" && !value.includes("\0"), "需要不含空字节的字符串。");
  return value;
}

export function name(value: unknown): string {
  const result = string(value).normalize("NFC").trim();
  check(result, "名称或 ID 不能为空。");
  return result;
}

export function strings(value: unknown): string[] {
  check(Array.isArray(value), "需要字符串数组。");
  return value.map(name);
}

export function bool(value: unknown): boolean {
  check(typeof value === "boolean", "需要布尔值。");
  return value;
}

export function integer(value: unknown): number {
  check(typeof value === "number" && Number.isSafeInteger(value), "需要整数。");
  return value;
}

export function oneOf<const T extends string>(value: unknown, choices: readonly T[]): T {
  check(choices.some((choice) => choice === value), "选项值不合法。");
  return value as T;
}

export function timestamp(value: unknown): string {
  const text = string(value);
  check(Number.isFinite(Date.parse(text)), "日期格式不合法。");
  return text;
}

export function serial(value: unknown): string | null {
  if (value == null) return null;
  const text = string(value);
  try {
    return normalizeSerialNumber(text);
  } catch {
    throw new HubError(400, "设备 SN 不能包含控制字符或超过 128 个字符。");
  }
}

export function relativeKey(value: unknown): string {
  const raw = string(value);
  check(!/^[\\/]/u.test(raw) && !raw.includes(":"), "禁止绝对路径或驱动器前缀。");
  try {
    return normalizeRelativePath(raw);
  } catch {
    throw new HubError(400, "相对路径为空或包含非法跳转段。");
  }
}
