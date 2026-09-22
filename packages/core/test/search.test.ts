import assert from "node:assert/strict";
import test from "node:test";

import type { SearchCandidate } from "../src/index.js";
import { DomainValidationError, searchPrograms } from "../src/index.js";

function candidate(
  id: string,
  fileName: string,
  parseStatus: "structured" | "legacy_unstructured" | "naming_error",
  customerId: string | null,
  updatedAt: string,
): SearchCandidate {
  const programId = `program-${id}`;
  const revisionId = `revision-${id}`;
  return {
    program: {
      id: programId,
      sourcePath: `programs/${fileName}`,
      currentFileName: fileName,
      status: "active",
      parseStatus,
      currentRevisionId: revisionId,
      businessUpdatedAt: updatedAt,
      syncedAt: "2026-03-01T00:00:00Z",
    },
    revision: {
      id: revisionId,
      programId,
      sha256: id.padEnd(64, "a").slice(0, 64),
      sizeBytes: 100,
      storageToken: "stored",
      status: "available",
      fileNameSnapshot: fileName,
      sourceUpdatedAt: updatedAt,
      createdAt: "2026-03-01T00:00:00Z",
      verifiedAt: "2026-03-01T00:01:00Z",
    },
    metadata: customerId === null
      ? null
      : {
          programId,
          customerId,
          customerName: customerId,
          modelId: "model-easy521",
          modelName: "Easy521",
          tubeCountId: "tube-ash",
          tubeCountName: "ASH",
          featureIds: [],
          featureNames: [],
          moduleIds: [],
          moduleNames: [],
          version: "V1.0.0",
        },
  };
}

test("searches active structured and historical programs by original filename across customers", () => {
  const candidates = [
    candidate("common", "通用__Easy521__ASH__-__-__V1.0.0.zip", "structured", "customer-common", "2026-01-01T00:00:00Z"),
    candidate("other", "客户乙__Easy521__ASH__-__-__V1.0.0.zip", "structured", "customer-b", "2026-02-01T00:00:00Z"),
    candidate("legacy", "(Easy521)_ASH_旧版.ZIP", "legacy_unstructured", null, "2025-01-01T00:00:00Z"),
    candidate("invalid", "Easy521_命名异常.zip", "naming_error", null, "2026-03-01T00:00:00Z"),
  ];
  const results = searchPrograms(candidates, { fileNameContains: "easy521", sort: "updated_desc" });
  assert.deepEqual(results.map((item) => item.program.id), [
    "program-other",
    "program-common",
    "program-legacy",
  ]);
});

test("supports browse-all and filename ordering without a recommendation", () => {
  const results = searchPrograms([
    candidate("b", "B.zip", "legacy_unstructured", null, "2026-02-01T00:00:00Z"),
    candidate("a", "A.zip", "legacy_unstructured", null, "2026-01-01T00:00:00Z"),
  ], { fileNameContains: "", sort: "file_name_asc" });
  assert.deepEqual(results.map((item) => item.program.currentFileName), ["A.zip", "B.zip"]);
});

test("excludes inactive, unavailable and stale entries", () => {
  const inactive = candidate("inactive", "inactive.zip", "legacy_unstructured", null, "2026-01-01T00:00:00Z");
  inactive.program.status = "inactive";
  const unavailable = candidate("unavailable", "unavailable.zip", "legacy_unstructured", null, "2026-01-01T00:00:00Z");
  unavailable.revision.status = "staged";
  const stale = candidate("stale", "stale.zip", "legacy_unstructured", null, "2026-01-01T00:00:00Z");
  stale.program.currentRevisionId = "another";
  assert.equal(searchPrograms([inactive, unavailable, stale], { fileNameContains: "", sort: "updated_desc" }).length, 0);
});

test("rejects oversized or control-character search input", () => {
  assert.throws(
    () => searchPrograms([], { fileNameContains: "查".repeat(181), sort: "updated_desc" }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "invalid_search_query",
  );
  assert.throws(
    () => searchPrograms([], { fileNameContains: "bad\nquery", sort: "updated_desc" }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "invalid_search_query",
  );
});
