import { compareCodePoint, uniqueSorted } from "./normalize.js";
import type { DictionaryTerm, DimensionKind, ProgramConfig } from "./types.js";

const fold = (text: string): string => text.normalize("NFC").toLowerCase();

const matches = (text: string, word: string): boolean => {
  if (/[^\x20-\x7e]/u.test(word)) return text.includes(word);
  const pureAlpha = /^[a-z]+$/u.test(word);
  const startsDigit = /^[0-9]/u.test(word);
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    const prev = text.charAt(i - 1);
    const next = text.charAt(i + word.length);
    if (pureAlpha) {
      if (!/[a-z]/u.test(prev + next)) return true;
    } else if (startsDigit) {
      if (!/[0-9]/u.test(prev) && !/[a-z0-9]/u.test(next)) return true;
    } else if (!/[a-z0-9]/u.test(prev + next)) {
      return true;
    }
  }
  return false;
};

// 只把独立的名称片段作为候选，避免把型号、工程描述和资料目录写入客户词典。
const nonCustomer = /通用|标准|默认|其他|其它|未知|未分类|客户|定制|专用|测试|调试|模板|样例|示例|展会|工程|程序|项目|方案|资料|文件|目录|备份|版本|历史|归档|临时|设备|配置|功能|模块|代码|源码|源文件|伺服|阀|通讯|通信|控制|汇川|雷赛|英威腾|亚德客|实点|耦合|变频|纱缸|双缸|液流机|气液机|染色机|改机|新缸|旧缸|新机|系列|管数|类型|软件|双布槽|双料桶|立式|卧式|智能|扭矩|固体|加盐|模拟量|直连|从机|主机|蒸汽|前轴|总线|电磁|摆布|摆动|零位|出布|提布|花洒|加碱|布槽|喷嘴|反转|找布头|转速表|电能|消耗|点控|新增|softwin|plc|hmi/iu;
const exactCustomerDir = /^(?:\p{Script=Han}{2,10}|\p{Script=Han}{2,8}[a-z]{2,8})$/iu;
const prefixCustomer = /^(?:\p{Script=Han}{3,10}|\p{Script=Han}{2,8}[a-z]{2,8})$/iu;
const beforeModel = /^(\p{Script=Han}{3,10})[ _（(-]*(?:tcp[_ -]*)?(?:easy[ -]?\d{3}|h[35]u)(?![a-z0-9])/iu;

export function inferCustomerName(relativePath: string): string | null {
  const parts = relativePath.normalize("NFC").split("/");
  const leaf = parts.pop()?.trim() ?? "";
  // 文件夹比工程名更明确。越靠近程序的客户目录越优先。
  for (const part of parts.reverse()) {
    const trimmed = part.trim();
    if (trimmed && exactCustomerDir.test(trimmed) && !nonCustomer.test(trimmed)) return trimmed;
    const head = trimmed.split(/[（(+＋]/u, 1)[0]?.trim();
    if (head && prefixCustomer.test(head) && !nonCustomer.test(head)) return head;
  }
  const prefix = beforeModel.exec(leaf)?.[1];
  return prefix && !nonCustomer.test(prefix) ? prefix : null;
}

const cleanCandidate = (raw: string, knownWords: ReadonlySet<string>): string | null => {
  let stripped = raw.trim().replace(/^带/u, "").replace(/带.+$/u, "");
  const hanAlpha = /^(\p{Script=Han}{2,8})([a-z]{2,8})$/iu.exec(stripped);
  if (hanAlpha?.[1] && hanAlpha[2] && knownWords.has(fold(hanAlpha[2]))) {
    stripped = hanAlpha[1];
  }
  if (!exactCustomerDir.test(stripped) || nonCustomer.test(stripped)) return null;
  return stripped;
};

/**
 * 为尚未标注客户的程序提取最多 3 个高置信疑似客户候选词（供详情抽屉一键采纳），
 * 不直接自动写入词典，避免将内嵌技术短语误建成垃圾客户。
 */
export function suggestCustomerCandidates(
  relativePath: string,
  terms: readonly DictionaryTerm[],
): string[] {
  const normalized = relativePath.normalize("NFC").replace(/\.zip$/iu, "");
  if (extractProgramConfig(relativePath, terms).customerId !== null) return [];

  const knownWords = new Set(
    terms
      .filter((t) => t.enabled)
      .flatMap((t) => [t.canonicalName, ...t.aliases])
      .map((w) => fold(w.trim()))
      .filter(Boolean),
  );
  const scored = new Map<string, number>();
  const add = (value: string | null, score: number) => {
    if (!value) return;
    const key = fold(value);
    if (knownWords.has(key)) return;
    if ((scored.get(value) ?? -1) < score) scored.set(value, score);
  };

  add(inferCustomerName(relativePath), 100);

  const tokens = normalized.split(/[/_+＋\-()（）[\],，&、\s]+/u);
  for (const token of tokens) {
    const direct = cleanCandidate(token, knownWords);
    if (direct) {
      add(direct, [...direct].length >= 3 && [...direct].length <= 6 ? 80 : 60);
      continue;
    }
    const hanRuns = token.match(/\p{Script=Han}{2,8}/gu) ?? [];
    for (const run of hanRuns) {
      const cleaned = cleanCandidate(run, knownWords);
      if (cleaned) add(cleaned, [...cleaned].length >= 3 && [...cleaned].length <= 6 ? 50 : 30);
    }
  }

  return [...scored.entries()]
    .sort((a, b) => b[1] - a[1] || [...b[0]].length - [...a[0]].length || compareCodePoint(a[0], b[0]))
    .slice(0, 3)
    .map(([name]) => name);
}

export const extractProgramConfig = (
  relativePath: string,
  terms: readonly DictionaryTerm[],
): ProgramConfig => {
  const text = fold(relativePath);
  const hits = terms.flatMap((term) => {
    if (term.enabled !== true) return [];
    const words = [term.canonicalName, ...term.aliases].map((name) => fold(name.trim()));
    const length = words.reduce((best, word) =>
      word && matches(text, word) ? Math.max(best, [...word].length) : best, 0);
    return length ? [{ term, length }] : [];
  });
  hits.sort((a, b) => b.length - a.length || a.term.sortOrder - b.term.sortOrder ||
    compareCodePoint(a.term.id, b.term.id));

  const single = (kind: DimensionKind) => hits.find(({ term }) => term.kind === kind)?.term.id ?? null;
  const multi = (kind: DimensionKind) =>
    uniqueSorted(hits.filter(({ term }) => term.kind === kind).map(({ term }) => term.id));
  return {
    plcModelId: single("plc_model"), machineSeriesId: single("machine_series"),
    tubeCountId: single("tube_count"), customerId: single("customer"),
    featureIds: multi("feature"), moduleIds: multi("module"),
  };
};
