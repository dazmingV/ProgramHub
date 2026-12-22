import { compareCodePoint } from "./normalize.js";
import {
  COMMON_CUSTOMER_ID,
  type FlexibleFilterQuery,
  type ProgramRecord,
  type ProgramSortOrder,
} from "./types.js";

const parseTimestamp = (iso: string): number => {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const sortPrograms = (
  items: readonly ProgramRecord[],
  sort: ProgramSortOrder = "updated_desc",
): ProgramRecord[] => {
  return [...items].sort((left, right) => {
    if (sort === "verified_first" && left.verifyStatus !== right.verifyStatus) {
      return left.verifyStatus === "verified" ? -1 : 1;
    }
    if (sort === "name_asc") {
      const byName = compareCodePoint(left.displayName, right.displayName);
      return byName !== 0 ? byName : compareCodePoint(left.relativePath, right.relativePath);
    }
    const timeDiff = parseTimestamp(right.sourceUpdatedAt) - parseTimestamp(left.sourceUpdatedAt);
    if (timeDiff !== 0) return timeDiff;
    return compareCodePoint(left.relativePath, right.relativePath);
  });
};

const containsAll = (haystack: readonly string[], needles: readonly string[]): boolean => {
  if (needles.length === 0) return true;
  const set = new Set(haystack);
  return needles.every((needle) => set.has(needle));
};

export const programSearchText = (
  program: ProgramRecord,
  termNames: Readonly<Record<string, string>> | undefined,
): string => {
  const parts: string[] = [program.relativePath, program.displayName, program.notes];
  if (termNames !== undefined) {
    const ids = [
      program.config.plcModelId,
      program.config.machineSeriesId,
      program.config.tubeCountId,
      program.config.customerId,
      ...program.config.featureIds,
      ...program.config.moduleIds,
    ];
    for (const id of ids) {
      if (id !== null && termNames[id] !== undefined) {
        parts.push(termNames[id]);
      }
    }
  }
  return parts.join(" ").normalize("NFC").toLowerCase();
};

/** 索引和逐条筛选共用客户范围，undefined 表示不限客户（含未标注）。 */
export function customerFilter(query: FlexibleFilterQuery): ReadonlySet<string> | undefined {
  if (query.customerScope === "all") return undefined;
  if (query.customerScope === "common_only") return new Set([COMMON_CUSTOMER_ID]);
  const ids = new Set(query.customerIds);
  if (query.customerScope === "common_and_selected") ids.add(COMMON_CUSTOMER_ID);
  return ids.size || query.customerScope === "selected_only" ? ids : undefined;
}

/** 客户命中任一项即可，功能、模块和关键词均需包含全部所选项。 */
export const filterPrograms = (
  programs: readonly ProgramRecord[],
  query: FlexibleFilterQuery,
  searchText?: ReadonlyMap<string, string>,
): ProgramRecord[] => {
  const keywordTokens = (query.keyword ?? "")
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean);

  const customers = customerFilter(query);

  const matched = programs.filter((program) => {
    if (!query.includeMissing && program.availability !== "available") return false;
    if (query.verifyStatus !== undefined && program.verifyStatus !== query.verifyStatus) return false;
    if (query.plcModelId !== undefined && program.config.plcModelId !== query.plcModelId) return false;
    if (query.machineSeriesId !== undefined && program.config.machineSeriesId !== query.machineSeriesId) {
      return false;
    }
    if (query.tubeCountId !== undefined && program.config.tubeCountId !== query.tubeCountId) return false;

    const customer = program.config.customerId;
    if (customers && (customer === null || !customers.has(customer))) return false;

    if (query.featureIds !== undefined && !containsAll(program.config.featureIds, query.featureIds)) {
      return false;
    }
    if (query.moduleIds !== undefined && !containsAll(program.config.moduleIds, query.moduleIds)) {
      return false;
    }

    if (!keywordTokens.length) return true;
    const text = searchText?.get(program.id) ?? programSearchText(program, query.termNames);
    return keywordTokens.every((token) => text.includes(token));
  });

  return sortPrograms(matched, query.sort ?? "updated_desc");
};
