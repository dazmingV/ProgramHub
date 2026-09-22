import assert from "node:assert/strict";
import test from "node:test";

import type { MatchCandidate } from "../src/index.js";
import { DomainValidationError, findExactMatches } from "../src/index.js";

function candidate(
  id: string,
  overrides: Partial<{
    customerId: string;
    modelId: string;
    tubeCountId: string;
    featureIds: string[];
    moduleIds: string[];
    version: string;
    fileName: string;
    updatedAt: string;
    status: "active" | "inactive";
    revisionStatus: "staged" | "available" | "rejected";
  }> = {},
): MatchCandidate {
  const revisionId = `revision-${id}`;
  const programId = `program-${id}`;
  return {
    program: {
      id: programId,
      sourcePath: `programs/${id}.zip`,
      currentFileName: overrides.fileName ?? `${id}.zip`,
      status: overrides.status ?? "active",
      parseStatus: "structured",
      currentRevisionId: revisionId,
      businessUpdatedAt: overrides.updatedAt ?? "2026-01-01T00:00:00Z",
      syncedAt: "2026-01-02T00:00:00Z",
    },
    revision: {
      id: revisionId,
      programId,
      sha256: "a".repeat(64),
      sizeBytes: 100,
      storageToken: "stored",
      status: overrides.revisionStatus ?? "available",
      fileNameSnapshot: overrides.fileName ?? `${id}.zip`,
      sourceUpdatedAt: overrides.updatedAt ?? "2026-01-01T00:00:00Z",
      createdAt: "2026-01-02T00:00:00Z",
      verifiedAt: "2026-01-02T00:00:00Z",
    },
    metadata: {
      programId,
      customerId: overrides.customerId ?? "customer-common",
      customerName: "客户",
      modelId: overrides.modelId ?? "model-easy521",
      modelName: "Easy521",
      tubeCountId: overrides.tubeCountId ?? "tube-ash-3t-4t",
      tubeCountName: "ASH-3T-4T",
      featureIds: overrides.featureIds ?? ["feature-servo", "feature-zero"],
      featureNames: ["伺服摆布", "机械零位"],
      moduleIds: overrides.moduleIds ?? ["module-leisai"],
      moduleNames: ["雷赛伺服"],
      version: overrides.version ?? "V1.0.0",
    },
  };
}

const baseQuery = {
  modelId: "model-easy521",
  tubeCountId: "tube-ash-3t-4t",
  featureIds: ["feature-zero", "feature-servo"],
  moduleIds: ["module-leisai"],
  commonCustomerId: "customer-common",
  sort: "updated_desc" as const,
};

test("matches exact unordered sets and rejects every added, missing or changed core condition", () => {
  const candidates = [
    candidate("exact"),
    candidate("missing-feature", { featureIds: ["feature-servo"] }),
    candidate("extra-feature", { featureIds: ["feature-servo", "feature-zero", "feature-valve"] }),
    candidate("other-module", { moduleIds: ["module-md800"] }),
    candidate("other-model", { modelId: "model-other" }),
    candidate("other-tube", { tubeCountId: "tube-other" }),
  ];
  const result = findExactMatches(candidates, baseQuery);
  assert.equal(result.status, "ready");
  assert.deepEqual(result.items.map((item) => item.program.id), ["program-exact"]);
});

test("treats undefined as incomplete and empty arrays as explicitly confirmed empty sets", () => {
  const incomplete = findExactMatches([], {
    commonCustomerId: "customer-common",
    sort: "updated_desc",
  });
  assert.equal(incomplete.status, "incomplete");
  assert.deepEqual(incomplete.missingFields, ["model", "tube_count", "features", "modules"]);

  const empty = candidate("empty", { featureIds: [], moduleIds: [] });
  const complete = findExactMatches([empty], { ...baseQuery, featureIds: [], moduleIds: [] });
  assert.equal(complete.status, "ready");
  assert.equal(complete.items.length, 1);
});

test("shows common only by default and common plus the selected customer", () => {
  const candidates = [
    candidate("common"),
    candidate("customer-a", { customerId: "customer-a" }),
    candidate("customer-b", { customerId: "customer-b" }),
  ];
  assert.deepEqual(
    findExactMatches(candidates, baseQuery).items.map((item) => item.program.id),
    ["program-common"],
  );
  assert.deepEqual(
    findExactMatches(candidates, { ...baseQuery, selectedCustomerId: "customer-a" }).items.map(
      (item) => item.program.id,
    ),
    ["program-common", "program-customer-a"],
  );
});

test("returns every version and supports updated-descending and filename-ascending ordering", () => {
  const candidates = [
    candidate("v1", { version: "V1.0.0", fileName: "B.zip", updatedAt: "2026-01-01T00:00:00Z" }),
    candidate("v2", { version: "V2.0.0", fileName: "A.zip", updatedAt: "2026-02-01T00:00:00Z" }),
  ];
  const newest = findExactMatches(candidates, baseQuery);
  assert.deepEqual(newest.items.map((item) => item.metadata.version), ["V2.0.0", "V1.0.0"]);
  const byName = findExactMatches(candidates, { ...baseQuery, sort: "file_name_asc" });
  assert.deepEqual(byName.items.map((item) => item.program.currentFileName), ["A.zip", "B.zip"]);
});

test("excludes inactive, unavailable and stale revisions", () => {
  const inactive = candidate("inactive", { status: "inactive" });
  const unavailable = candidate("unavailable", { revisionStatus: "staged" });
  const stale = candidate("stale");
  stale.program.currentRevisionId = "another-revision";
  assert.equal(findExactMatches([inactive, unavailable, stale], baseQuery).items.length, 0);
});

test("rejects duplicate or malformed query IDs instead of silently normalizing them", () => {
  assert.throws(
    () => findExactMatches([], { ...baseQuery, featureIds: ["feature-servo", "feature-servo"] }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "duplicate_identifier",
  );
  assert.throws(
    () => findExactMatches([], { ...baseQuery, modelId: " model-easy521" }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "invalid_identifier",
  );
});
