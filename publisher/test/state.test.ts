import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { PublisherStateStore } from "../src/state.js";

test("state round-trips per repository and survives reload", async () => {
  const dir = await mkdtemp(join(tmpdir(), "program-hub-state-"));
  try {
    const store = new PublisherStateStore(dir);
    assert.equal(await store.get("repo-a"), null);
    await store.saveCommitted({
      repositoryId: "repo-a",
      batchId: "batch-1",
      manifestHash: "h1",
      svnRevision: "10",
      committedAt: "2026-09-23T00:00:00.000Z",
    });
    const reloaded = new PublisherStateStore(dir);
    const state = await reloaded.get("repo-a");
    assert.equal(state?.lastCommittedBatchId, "batch-1");
    assert.equal(state?.lastManifestHash, "h1");
    assert.equal(await reloaded.get("repo-b"), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
