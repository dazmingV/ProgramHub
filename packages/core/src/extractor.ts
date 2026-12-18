import { compareCodePoint, uniqueSorted } from "./normalize.js";
import type { DictionaryTerm, DimensionKind, ProgramConfig } from "./types.js";

const fold = (text: string): string => text.normalize("NFC").toLowerCase();

const matches = (text: string, word: string): boolean => {
  if (/[^\x20-\x7e]/u.test(word)) return text.includes(word);
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    if (!/[a-z0-9]/u.test(text.charAt(i - 1) + text.charAt(i + word.length))) return true;
  }
  return false;
};

export const extractProgramConfig = (
  relativePath: string, terms: readonly DictionaryTerm[],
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
