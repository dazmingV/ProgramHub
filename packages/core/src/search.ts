import type {
  FileRevisionRecord,
  ProgramMetadataRecord,
  ProgramRecord,
} from "@program-hub/contracts";

import { DomainValidationError } from "./errors.js";

export interface SearchCandidate {
  program: ProgramRecord;
  revision: FileRevisionRecord;
  metadata: ProgramMetadataRecord | null;
}

export interface SearchQuery {
  fileNameContains: string;
  sort: "updated_desc" | "file_name_asc";
}

function compareFileName(left: SearchCandidate, right: SearchCandidate): number {
  const leftName = left.program.currentFileName.normalize("NFC");
  const rightName = right.program.currentFileName.normalize("NFC");
  if (leftName < rightName) return -1;
  if (leftName > rightName) return 1;
  return left.program.id.localeCompare(right.program.id);
}

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || (codePoint >= 127 && codePoint <= 159));
  });
}

export function searchPrograms(
  candidates: readonly SearchCandidate[],
  query: SearchQuery,
): SearchCandidate[] {
  const normalizedQuery = query.fileNameContains.normalize("NFC");
  if ([...normalizedQuery].length > 180 || containsControlCharacter(normalizedQuery)) {
    throw new DomainValidationError(
      "invalid_search_query",
      "文件名搜索词不能超过 180 个 Unicode 字符或包含控制字符。",
    );
  }
  const foldedQuery = normalizedQuery.toLocaleLowerCase("zh-CN");
  const items = candidates.filter(({ program, revision }) =>
    program.status === "active" &&
    program.parseStatus !== "naming_error" &&
    program.currentRevisionId === revision.id &&
    revision.status === "available" &&
    program.currentFileName.normalize("NFC").toLocaleLowerCase("zh-CN").includes(foldedQuery),
  );

  items.sort((left, right) => {
    if (query.sort === "file_name_asc") return compareFileName(left, right);
    const timeOrder = right.program.businessUpdatedAt.localeCompare(left.program.businessUpdatedAt);
    return timeOrder === 0 ? compareFileName(left, right) : timeOrder;
  });
  return items;
}
