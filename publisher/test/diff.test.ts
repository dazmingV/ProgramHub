import assert from "node:assert/strict";
import test from "node:test";

import type { PublishManifestV1 } from "@program-hub/contracts";

import type { ClassifiedFile } from "../src/classify.js";
import { planChanges } from "../src/diff.js";

const classified = (
  path: string,
  sha256: string,
  status: "structured" | "legacy_unstructured" | "naming_error" = "structured",
): ClassifiedFile => ({
  scan: { path, sizeBytes: 10, sha256, sourceTime: "2026-09-23T00:00:00.000Z" },
  parse:
    status === "structured"
      ? { status, fileName: path, metadata: {} as never, errors: [] }
      : { status, fileName: path, metadata: null, errors: [{ field: "version", code: "invalid_version", reason: "x" }] },
});

const manifestFile = (path: string, sha256: string) => ({
  path,
  sizeBytes: 10,
  sha256,
  sourceTime: "2026-09-20T00:00:00.000Z",
  parseStatus: "structured" as const,
});

const previousManifest = (files: ReturnType<typeof manifestFile>[]): PublishManifestV1 => ({
  version: 1,
  repositoryId: "repo",
  repositoryRelativePath: "",
  svnRevision: "10",
  generatedAt: "2026-09-20T00:00:00.000Z",
  previousManifestHash: null,
  files,
});

test("first publish treats everything as adds without removes", () => {
  const plan = planChanges(null, [classified("a.zip", "a".repeat(64)), classified("legacy 文件.zip", "c".repeat(64), "legacy_unstructured")]);
  assert.equal(plan.adds.length, 2);
  assert.equal(plan.removes.length, 0);
  assert.equal(plan.renameCandidates.length, 0);
});

test("detects add, replace, remove and unchanged", () => {
  const previous = previousManifest([
    manifestFile("same.zip", "s".repeat(64)),
    manifestFile("changed.zip", "o".repeat(64)),
    manifestFile("gone.zip", "g".repeat(64)),
  ]);
  const plan = planChanges(previous, [
    classified("same.zip", "s".repeat(64)),
    classified("changed.zip", "n".repeat(64)),
    classified("new.zip", "w".repeat(64)),
  ]);
  assert.deepEqual(plan.adds.map((f) => f.scan.path), ["new.zip"]);
  assert.deepEqual(plan.replaces.map((f) => f.scan.path), ["changed.zip"]);
  assert.deepEqual(plan.removes.map((f) => f.path), ["gone.zip"]);
  assert.deepEqual(plan.unchanged.map((f) => f.scan.path), ["same.zip"]);
});

test("pairs a unique same-hash remove+add as a rename candidate", () => {
  const previous = previousManifest([manifestFile("old__name.zip", "r".repeat(64))]);
  const plan = planChanges(previous, [classified("new__name.zip", "r".repeat(64))]);
  assert.deepEqual(plan.renameCandidates, [{ from: "old__name.zip", to: "new__name.zip", sha256: "r".repeat(64), sizeBytes: 10 }]);
  assert.equal(plan.adds.length, 0);
  assert.equal(plan.removes.length, 0);
});

test("marks many-to-one hash matches as ambiguous and blocks nothing else", () => {
  const previous = previousManifest([
    manifestFile("a1.zip", "x".repeat(64)),
    manifestFile("a2.zip", "x".repeat(64)),
  ]);
  const plan = planChanges(previous, [classified("b.zip", "x".repeat(64))]);
  assert.equal(plan.ambiguousRenames.length, 2);
  assert.equal(plan.renameCandidates.length, 0);
});

test("naming errors are anomalies excluded from content actions", () => {
  const previous = previousManifest([manifestFile("bad.zip", "b".repeat(64))]);
  const plan = planChanges(previous, [classified("bad.zip", "b".repeat(64), "naming_error")]);
  assert.equal(plan.anomalies.length, 1);
  assert.equal(plan.unchanged.length, 0);
  assert.equal(plan.replaces.length, 0);
});
