import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { COMMON_CUSTOMER_ID } from "@program-hub/core";

import { createLocalHubServer } from "./app.js";
import { getDatabaseStats, openLocalDatabase } from "./db.js";

describe("openLocalDatabase", () => {
  it("initializes schema idempotently and seeds common customer", () => {
    const dir = mkdtempSync(join(tmpdir(), "program-hub-db-"));
    const dbPath = join(dir, "test.sqlite");
    try {
      const db1 = openLocalDatabase(dbPath);
      const stats1 = getDatabaseStats(db1);
      assert.equal(stats1.dictionaryTerms, 1);
      assert.equal(stats1.programs, 0);
      db1.close();

      const db2 = openLocalDatabase(dbPath);
      const stats2 = getDatabaseStats(db2);
      assert.equal(stats2.dictionaryTerms, 1);
      const common = db2.sqlite
        .prepare("SELECT id, canonical_name FROM dictionary_terms WHERE id = ?")
        .get(COMMON_CUSTOMER_ID) as { id: string; canonical_name: string } | undefined;
      assert.equal(common?.canonical_name, "通用");
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces foreign key and check constraints", () => {
    const db = openLocalDatabase(":memory:");
    try {
      assert.throws(() => {
        db.sqlite
          .prepare(
            `INSERT INTO programs
             (id, relative_path, display_name, kind, availability, verify_status, customer_id,
              file_count, size_bytes, source_updated_at, last_scanned_at, created_at, updated_at)
             VALUES ('p1', 'Easy521/a', 'a', 'hcp_dir', 'available', 'auto', 'non_existent_customer',
              1, 100, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
          )
          .run();
      });
    } finally {
      db.close();
    }
  });
});

describe("createLocalHubServer", () => {
  it("serves GET /api/health and returns 404 for unknown API routes", async () => {
    const db = openLocalDatabase(":memory:");
    const server = createLocalHubServer({ db });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    try {
      const address = server.address();
      assert.ok(address !== null && typeof address === "object");
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const body = (await healthRes.json()) as {
        status: string;
        stats: { dictionaryTerms: number; programs: number };
      };
      assert.equal(body.status, "ok");
      assert.equal(body.stats.dictionaryTerms, 1);
      assert.equal(body.stats.programs, 0);

      const notFoundRes = await fetch(`${baseUrl}/api/unknown`);
      assert.equal(notFoundRes.status, 404);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      db.close();
    }
  });

  it("exposes the tracked release version in source development mode", async () => {
    const db = openLocalDatabase(":memory:");
    const developmentRelease = { version: "1.0.6", modifiedAt: "2026-12-24T00:00:00.000Z", notes: "- 版本记录\n- 回退" };
    const server = createLocalHubServer({ db, developmentRelease });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    try {
      const address = server.address();
      assert.ok(address !== null && typeof address === "object");
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const health = await (await fetch(`${baseUrl}/api/health`)).json();
      assert.equal(health.version, "1.0.6");
      assert.equal(health.development, true);
      const status = await (await fetch(`${baseUrl}/api/updates`)).json();
      assert.equal(status.development, true);
      assert.equal(status.notes, developmentRelease.notes);
      assert.deepEqual(status.history, { current: "source", versions: [{ id: "source",
        version: developmentRelease.version, activatedAt: developmentRelease.modifiedAt }] });
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      db.close();
    }
  });
});
