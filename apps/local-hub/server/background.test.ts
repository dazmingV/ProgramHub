import assert from "node:assert/strict";
import { it } from "node:test";

import { configuredPort, isProgramHubHealth } from "./background.js";

it("uses the configured local port and falls back for invalid values", () => {
  assert.equal(configuredPort("4395"), 4395);
  assert.equal(configuredPort(undefined), 4310);
  for (const value of ["", "abc", "0", "-1", "65536", "1.5"]) assert.equal(configuredPort(value), 4310);
});

it("recognizes only the ProgramHub health response before reusing a running service", () => {
  assert.equal(isProgramHubHealth({ status: "ok", version: "1.0.2", nodeVersion: "v24.24.0", dbPath: "data.sqlite" }), true);
  assert.equal(isProgramHubHealth({ status: "ok" }), false);
  assert.equal(isProgramHubHealth(null), false);
  assert.equal(isProgramHubHealth([]), false);
});
