import { compareCodePoint } from "./normalize.js";
import {
  COMMON_CUSTOMER_ID,
  type FlexibleFilterQuery,
  type ProgramRecord,
  type ProgramSortOrder,
  type StrictMatchQuery,
  type StrictMatchResult,
  type StrictMissingField,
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

const hasSameSet = (leftValues: readonly string[], rightValues: readonly string[]): boolean => {
  const leftSet = new Set(leftValues);
  const rightSet = new Set(rightValues);
  if (leftSet.size !== rightSet.size) return false;
  for (const value of leftSet) {
    if (!rightSet.has(value)) return false;
  }
  return true;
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
  return parts.join(" ").normalize("NFC").toLocaleLowerCase();
};

/** 灵活筛选＋多关键词检索：任意组合 6 维度条件，越选越窄。 */
export const filterPrograms = (
  programs: readonly ProgramRecord[],
  query: FlexibleFilterQuery,
  searchText?: ReadonlyMap<string, string>,
): ProgramRecord[] => {
  const keywordTokens = (query.keyword ?? "")
    .normalize("NFC")
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/u)
    .filter(Boolean);

  const scope = query.customerScope ?? (query.customerId ? "common_and_selected" : "all");

  const matched = programs.filter((program) => {
    if (!query.includeMissing && program.availability !== "available") return false;
    if (query.verifyStatus !== undefined && program.verifyStatus !== query.verifyStatus) return false;
    if (query.plcModelId !== undefined && program.config.plcModelId !== query.plcModelId) return false;
    if (query.machineSeriesId !== undefined && program.config.machineSeriesId !== query.machineSeriesId) {
      return false;
    }
    if (query.tubeCountId !== undefined && program.config.tubeCountId !== query.tubeCountId) return false;

    if (scope === "common_only") {
      if (program.config.customerId !== COMMON_CUSTOMER_ID) return false;
    } else if (scope === "selected_only" && query.customerId !== undefined) {
      if (program.config.customerId !== query.customerId) return false;
    } else if (scope === "common_and_selected" && query.customerId !== undefined) {
      const cust = program.config.customerId;
      if (cust !== COMMON_CUSTOMER_ID && cust !== query.customerId) return false;
    }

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

/**
 * 严格精确匹配：PLC 型号、设备系列、管数、功能集合、模块集合必须全部显式确认，
 * 且功能／模块集合无序完全相等；客户仅作展示范围筛选（默认通用，选中客户后展示通用＋该客户）。
 */
export const matchProgramsStrict = (
  programs: readonly ProgramRecord[],
  query: StrictMatchQuery,
): StrictMatchResult => {
  const missingFields: StrictMissingField[] = [];
  if (!query.plcModelId) missingFields.push("plc_model");
  if (!query.machineSeriesId) missingFields.push("machine_series");
  if (!query.tubeCountId) missingFields.push("tube_count");
  if (query.featureIds === undefined) missingFields.push("feature");
  if (query.moduleIds === undefined) missingFields.push("module");

  if (missingFields.length > 0) {
    return { complete: false, missingFields, items: [] };
  }

  const commonId = query.commonCustomerId ?? COMMON_CUSTOMER_ID;
  const selectedCustomer = query.selectedCustomerId ?? null;
  const includeAuto = query.includeAutoVerified ?? true;
  const targetFeatures = query.featureIds ?? [];
  const targetModules = query.moduleIds ?? [];

  const matched = programs.filter((program) => {
    if (program.availability !== "available") return false;
    if (!includeAuto && program.verifyStatus !== "verified") return false;
    if (program.config.plcModelId !== query.plcModelId) return false;
    if (program.config.machineSeriesId !== query.machineSeriesId) return false;
    if (program.config.tubeCountId !== query.tubeCountId) return false;

    const customerId = program.config.customerId;
    if (selectedCustomer === null || selectedCustomer === commonId) {
      if (customerId !== commonId) return false;
    } else if (customerId !== commonId && customerId !== selectedCustomer) {
      return false;
    }

    if (!hasSameSet(program.config.featureIds, targetFeatures)) return false;
    if (!hasSameSet(program.config.moduleIds, targetModules)) return false;
    return true;
  });

  return {
    complete: true,
    missingFields: [],
    items: sortPrograms(matched, query.sort ?? "updated_desc"),
  };
};
