import assert from "node:assert/strict";
import { it } from "node:test";

import { buildLaunchConfig, configuredPort, isProgramHubHealth } from "./background.js";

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

it("forwards only ProgramHub settings into the background launch config", () => {
  const config = buildLaunchConfig("C:\\app\\server\\launcher.js", {
    PROGRAM_HUB_PORT: "4395", PROGRAM_HUB_DB_PATH: "C:\\data\\data.sqlite",
    PROGRAM_HUB_HOME: "C:\\app", PATH: "C:\\Windows", SECRET_TOKEN: "not-forwarded",
  }, "out.log", "err.log");
  assert.deepEqual(config.env, {
    PROGRAM_HUB_PORT: "4395", PROGRAM_HUB_DB_PATH: "C:\\data\\data.sqlite",
    PROGRAM_HUB_HOME: "C:\\app", PROGRAM_HUB_SKIP_BROWSER: "1",
  });
  assert.equal(config.entry, "C:\\app\\server\\launcher.js");
  assert.equal(config.stdout, "out.log");
});
