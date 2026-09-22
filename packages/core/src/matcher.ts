import type {
  FileRevisionRecord,
  ProgramMetadataRecord,
  ProgramRecord,
} from "@program-hub/contracts";

import { DomainValidationError } from "./errors.js";

export interface MatchCandidate {
  program: ProgramRecord;
  revision: FileRevisionRecord;
  metadata: ProgramMetadataRecord;
}

export interface MatchQuery {
  modelId?: string;
  tubeCountId?: string;
  featureIds?: readonly string[];
  moduleIds?: readonly string[];
  selectedCustomerId?: string;
  commonCustomerId: string;
  sort: "updated_desc" | "file_name_asc";
}

export type MatchQueryResult =
  | { status: "incomplete"; missingFields: readonly ("model" | "tube_count" | "features" | "modules")[]; items: readonly [] }
  | { status: "ready"; missingFields: readonly []; items: readonly MatchCandidate[] };

function validateId(value: string, field: string): void {
  if (value.length === 0 || value.trim() !== value) {
    throw new DomainValidationError("invalid_identifier", `${field} 必须是非空且无首尾空格的稳定 ID。`);
  }
}

function toIdSet(values: readonly string[], field: string): Set<string> {
  const result = new Set<string>();
  for (const value of values) {
    validateId(value, field);
    if (result.has(value)) {
      throw new DomainValidationError("duplicate_identifier", `${field} 不能包含重复 ID。`);
    }
    result.add(value);
  }
  return result;
}

function sameSet(left: ReadonlySet<string>, rightValues: readonly string[]): boolean {
  if (left.size !== rightValues.length) return false;
  return rightValues.every((value) => left.has(value));
}

function compareFileName(left: MatchCandidate, right: MatchCandidate): number {
  const leftName = left.program.currentFileName.normalize("NFC");
  const rightName = right.program.currentFileName.normalize("NFC");
  if (leftName < rightName) return -1;
  if (leftName > rightName) return 1;
  return left.program.id.localeCompare(right.program.id);
}

export function findExactMatches(
  candidates: readonly MatchCandidate[],
  query: MatchQuery,
): MatchQueryResult {
  const { modelId, tubeCountId, featureIds: requestedFeatureIds, moduleIds: requestedModuleIds } = query;
  const missingFields: ("model" | "tube_count" | "features" | "modules")[] = [];
  if (modelId === undefined) missingFields.push("model");
  if (tubeCountId === undefined) missingFields.push("tube_count");
  if (requestedFeatureIds === undefined) missingFields.push("features");
  if (requestedModuleIds === undefined) missingFields.push("modules");
  if (missingFields.length > 0) return { status: "incomplete", missingFields, items: [] };
  if (
    modelId === undefined ||
    tubeCountId === undefined ||
    requestedFeatureIds === undefined ||
    requestedModuleIds === undefined
  ) {
    throw new DomainValidationError("incomplete_query", "配置完整性检查失败。");
  }

  validateId(modelId, "modelId");
  validateId(tubeCountId, "tubeCountId");
  validateId(query.commonCustomerId, "commonCustomerId");
  if (query.selectedCustomerId !== undefined) validateId(query.selectedCustomerId, "selectedCustomerId");
  const featureIds = toIdSet(requestedFeatureIds, "featureIds");
  const moduleIds = toIdSet(requestedModuleIds, "moduleIds");
  const visibleCustomers = new Set([query.commonCustomerId]);
  if (query.selectedCustomerId !== undefined) visibleCustomers.add(query.selectedCustomerId);

  const items = candidates.filter(({ program, revision, metadata }) =>
    program.status === "active" &&
    program.parseStatus === "structured" &&
    program.currentRevisionId === revision.id &&
    revision.status === "available" &&
    metadata.modelId === modelId &&
    metadata.tubeCountId === tubeCountId &&
    sameSet(featureIds, metadata.featureIds) &&
    sameSet(moduleIds, metadata.moduleIds) &&
    visibleCustomers.has(metadata.customerId),
  );

  items.sort((left, right) => {
    if (query.sort === "file_name_asc") return compareFileName(left, right);
    const timeOrder = right.program.businessUpdatedAt.localeCompare(left.program.businessUpdatedAt);
    return timeOrder === 0 ? compareFileName(left, right) : timeOrder;
  });

  return { status: "ready", missingFields: [], items };
}
