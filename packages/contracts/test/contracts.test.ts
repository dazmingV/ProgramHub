import assert from "node:assert/strict";
import test from "node:test";

import { CAPACITY_POLICY, PUBLISH_MANIFEST_VERSION } from "../src/index.js";

test("capacity thresholds preserve warning before stop", () => {
  assert.equal(CAPACITY_POLICY.warningRatio, 0.7);
  assert.equal(CAPACITY_POLICY.stopRatio, 0.85);
  assert.ok(CAPACITY_POLICY.warningRatio < CAPACITY_POLICY.stopRatio);
});

test("manifest contract starts at version one", () => {
  assert.equal(PUBLISH_MANIFEST_VERSION, 1);
});

import { canonicalizeJson, computePublishManifestHash } from "../src/index.js";

test("manifest hash is stable regardless of file order and key order", async () => {
  const files = [
    { path: "a.zip", sizeBytes: 1, sha256: "a".repeat(64), sourceTime: "2026-09-23T00:00:00.000Z", parseStatus: "structured" as const },
    { path: "b.zip", sizeBytes: 2, sha256: "b".repeat(64), sourceTime: "2026-09-23T00:00:00.000Z", parseStatus: "structured" as const },
  ];
  const content = { repositoryRelativePath: "", svnRevision: "7", previousManifestHash: null, files };
  const reordered = { files: [files[1], files[0]], svnRevision: "7", previousManifestHash: null, repositoryRelativePath: "" };
  assert.equal(computePublishManifestHash(content), computePublishManifestHash(reordered));
  assert.equal(canonicalizeJson({ b: 1, a: 2 }), canonicalizeJson({ a: 2, b: 1 }));
});
