import assert from "node:assert/strict";
import test from "node:test";

import type { ParseStatus } from "@program-hub/contracts";

import { canonicalizeJson, buildManifest, computeManifestHash, manifestHashOf } from "../src/manifest.js";

const file = (path: string, sha256: string, parseStatus: ParseStatus = "structured") => ({
  path,
  sizeBytes: 10,
  sha256,
  sourceTime: "2026-09-23T00:00:00.000Z",
  parseStatus,
});

test("canonicalize sorts object keys recursively", () => {
  assert.equal(canonicalizeJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }), canonicalizeJson({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }));
});

test("manifest hash ignores generatedAt but covers content", () => {
  const base = {
    repositoryId: "repo",
    repositoryRelativePath: "programs",
    svnRevision: "42",
    previousManifestHash: null,
    files: [file("a.zip", "a".repeat(64)), file("b.zip", "b".repeat(64))],
  };
  const first = buildManifest({ ...base, generatedAt: "2026-09-23T00:00:00.000Z" });
  const second = buildManifest({ ...base, generatedAt: "2026-09-23T01:00:00.000Z" });
  assert.equal(manifestHashOf(first), manifestHashOf(second));

  const changed = buildManifest({ ...base, svnRevision: "43" });
  assert.notEqual(manifestHashOf(first), manifestHashOf(changed));

  const reordered = buildManifest({ ...base, files: [base.files[1], base.files[0]] });
  assert.equal(manifestHashOf(first), manifestHashOf(reordered));
});

test("computeManifestHash changes when previous manifest hash changes", () => {
  const content = {
    repositoryRelativePath: "",
    svnRevision: "1",
    previousManifestHash: null,
    files: [file("a.zip", "a".repeat(64))],
  };
  const next = { ...content, previousManifestHash: computeManifestHash(content) };
  assert.notEqual(computeManifestHash(content), computeManifestHash(next));
});
