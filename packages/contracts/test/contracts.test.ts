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
