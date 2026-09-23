import assert from "node:assert/strict";
import test from "node:test";

import { loadPublisherConfig } from "../src/config.js";

const validEnvironment = {
  PROGRAM_HUB_BASE_URL: "https://program-hub.example.com",
  PROGRAM_HUB_REPOSITORY_ID: "huichuan-programs",
  PROGRAM_HUB_SVN_WORKING_COPY: "C:\\SVN\\Programs",
  PROGRAM_HUB_CREDENTIAL_SERVICE: "ProgramHub",
  PROGRAM_HUB_CREDENTIAL_ACCOUNT: "publisher",
};

test("loads a non-secret publisher configuration", () => {
  const config = loadPublisherConfig(validEnvironment);
  assert.equal(config.baseUrl.origin, "https://program-hub.example.com");
  assert.equal(config.repositoryId, "huichuan-programs");
});

test("rejects missing required configuration", () => {
  assert.throws(
    () => loadPublisherConfig({ ...validEnvironment, PROGRAM_HUB_REPOSITORY_ID: "" }),
    /PROGRAM_HUB_REPOSITORY_ID/,
  );
});

test("rejects plaintext HTTP for non-local services", () => {
  assert.throws(
    () => loadPublisherConfig({ ...validEnvironment, PROGRAM_HUB_BASE_URL: "http://program-hub.example.com" }),
    /must use HTTPS/,
  );
});

test("allows HTTP for a local development runtime", () => {
  const config = loadPublisherConfig({
    ...validEnvironment,
    PROGRAM_HUB_BASE_URL: "http://127.0.0.1:3000",
  });
  assert.equal(config.baseUrl.origin, "http://127.0.0.1:3000");
});

test("accepts a numeric SVN revision override for direct folder mode", () => {
  const config = loadPublisherConfig({ ...validEnvironment, PROGRAM_HUB_SVN_REVISION: "1234" });
  assert.equal(config.svnRevisionOverride, "1234");
});

test("defaults SVN revision override to undefined when unset", () => {
  const config = loadPublisherConfig(validEnvironment);
  assert.equal(config.svnRevisionOverride, undefined);
});

test("rejects a non-numeric SVN revision override", () => {
  assert.throws(
    () => loadPublisherConfig({ ...validEnvironment, PROGRAM_HUB_SVN_REVISION: "r1234" }),
    /PROGRAM_HUB_SVN_REVISION/,
  );
});
