import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { it, type TestContext } from "node:test";
import { createLocalHubServer } from "./app.js";
import { fixture } from "./fixture.test-helper.js";
import { exportSnapshot, importSnapshot } from "./snapshot.js";
import { scanPrograms } from "./scanner.js";

async function api(t: TestContext) {
  const ctx = fixture(t);
  const reveals: string[] = [];
  const server = createLocalHubServer({
    revealFile: async (path) => { reveals.push(path); return { revealed: true }; },
    db: ctx.db, reveal: async (_, p) => {
      assert.equal(p.displayName, "标准");
      return { revealed: true };
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port + "/api/";
  async function call(path: string, method = "GET", data?: unknown, status = 200) {
    const response = await fetch(base + path, {
      method, headers: { "content-type": "application/json" },
      ...(data === undefined ? {} : { body: typeof data === "string" ? data : JSON.stringify(data) }),
    });
    const result = await response.json();
    assert.equal(response.status, status, method + " " + path + ": " + JSON.stringify(result).slice(0, 300));
    if (status >= 400) {
      assert.deepEqual(Object.keys(result), ["error"]);
      assert.match(result.error, /[\u4e00-\u9fa5]/u);
      assert.doesNotMatch(result.error, /Error|stack|\.ts:/u);
    }
    return result;
  }
  return { ...ctx, call, base, reveals };
}

it("serves settings and dictionary CRUD, rejects malformed requests and protects common", async (t) => {
  const { call, settings, base } = await api(t);
  assert.equal((await call("health")).status, "ok");
  assert.deepEqual(await call("settings"), settings);
  assert.deepEqual((await call("settings", "PUT", { ignoredDirs: ["A\\B"] })).ignoredDirs, ["A/B"]);
  await call("settings", "PUT", { ignoredDirs: [false] }, 400);
  await call("settings", "PUT", { defaultCleanExport: "false" }, 400);
  const term = await call("dictionaries", "POST", { kind: "feature", canonicalName: "测试" });
  await call("dictionaries", "POST", term, 409);
  await call("dictionaries", "POST", { kind: "feature", canonicalName: "测试" }, 409);
  const route = "dictionaries/" + term.id;
  assert.equal((await call(route, "PUT", { enabled: false })).enabled, false);
  await call(route, "DELETE");
  await call(route, "DELETE", undefined, 404);
  for (const patch of [{ canonicalName: "客户" }, { enabled: false }, { kind: "module" }]) {
    await call("dictionaries/customer_common", "PUT", patch, 400);
  }
  await call("dictionaries/customer_common", "DELETE", undefined, 400);
  await call("dictionaries/seed", "POST");
  assert.equal((await call("dictionaries")).length, 45);
  await call("programs/absent", "GET", undefined, 404);
  await call("programs?sort=bad", "GET", undefined, 400);
  await call("programs/match", "POST", { featureIds: 1 }, 400);
  await call("records", "POST", { programId: "absent" }, 404);
  await call("settings", "PUT", { svnRootPath: "x".repeat(20 * 1024 * 1024) }, 400);
  const cross = await fetch(base + "scan", { method: "POST", headers: { origin: "https://example.org" } });
  assert.equal(cross.status, 400);
});

it("runs scan, flexible and strict queries, edit, reveal route, export, record filters and snapshot routes", async (t) => {
  const { file, call } = await api(t);
  file("Easy521_ASH_1-2T/标准/主.hcp");
  file("other.zip");
  await call("dictionaries/seed", "POST");
  assert.equal((await call("scan", "POST")).added, 2);
  const [p] = await call("programs?customerScope=common_only");
  const path = "programs/" + p.id;
  assert.deepEqual(await call(path), p);
  await call(path, "PUT", { config: { plcModelId: "feat_zero" } }, 400);
  const updated = await call(path, "PUT", { config: { featureIds: ["feat_zero"], moduleIds: ["mod_etc"] },
    verifyStatus: "verified", notes: "记录" });
  const q = new URLSearchParams({ ...updated.config, keyword: "机械零位 记录", customerScope: "selected_only",
    verifyStatus: "verified", includeMissing: "false", sort: "name_asc" });
  assert.deepEqual(await call("programs?" + q), [updated]);
  assert.equal((await call("programs/match", "POST", {})).complete, false);
  assert.deepEqual((await call("programs/match", "POST", updated.config)).items, [updated]);
  assert.equal((await call(path + "/reveal", "POST", { record: true })).record.action, "reveal");
  await call(path + "/export", "POST", { serialNumber: "x\ny" }, 400);
  const exported = await call(path + "/export", "POST", { serialNumber: " SN01 " });
  assert.equal(exported.record.serialNumber, "SN01");
  const manual = await call("records", "POST", { programId: p.id, serialNumber: "SN02", notes: "借用" });
  assert.deepEqual(await call("records?serialNumber=SN02&keyword=借用&action=record_only&from=2000-01-01&to=2099-12-31"), [manual]);
  assert.equal((await call("records?to=2000-01-01")).length, 0);
  assert.equal((await call("records")).length, 3);
  const snapshot = await call("snapshot/export");
  assert.ok(!Object.hasOwn(snapshot.settings, "svnRootPath") && !Object.hasOwn(snapshot.settings, "exportRootPath"));
  await call("snapshot/import", "POST", { mode: "merge", snapshot });
  await call("snapshot/import", "POST", { mode: "replace", snapshot });
  assert.deepEqual(await call("records"), snapshot.exportRecords);
  await call("snapshot/import", "POST", "{broken", 400);
  for (const bad of [{ version: 2 }, { programs: [null] }, { programs: [{ ...updated, relativePath: "../a" }] },
    { programs: [{ ...updated, relativePath: "/absolute" }] }, { exportRecords: [{ ...manual, programId: "bad" }] },
    { dictionaryTerms: snapshot.dictionaryTerms.map((term: { id: string }) =>
      term.id === "customer_common" ? { ...term, enabled: false } : term) }]) {
    await call("snapshot/import", "POST", { mode: "replace", snapshot: { ...snapshot, ...bad } }, 400);
    const current = await call("snapshot/export");
    assert.deepEqual({ ...current, exportedAt: snapshot.exportedAt }, snapshot);
  }
});

it("round-trips replace into a fresh database, merges independent IDs and keeps verified edits", (t) => {
  const src = fixture(t);
  const dest = fixture(t);
  for (const ctx of [src, dest]) {
    ctx.file("H5U/工程/x.hcp");
    ctx.repo.seedDefaultDictionaryTerms();
    ctx.repo.applyScanResults(scanPrograms(ctx.settings).entries);
  }
  const [a] = src.repo.listPrograms();
  const [b] = dest.repo.listPrograms();
  assert.ok(a && b && a.id !== b.id);
  const add = (ctx: typeof src) => ctx.repo.createDictionaryTerm({ kind: "feature", canonicalName: "同名" });
  const left = add(src);
  const right = add(dest);
  src.repo.updateSettings({ ignoredDirs: ["资料"], defaultCleanExport: false });
  src.repo.updateProgramConfig(a.id, { verifyStatus: "verified", notes: "远端", featureIds: [left.id] });
  src.repo.createExportRecord({ programId: a.id, serialNumber: "01" });
  const snapshot = exportSnapshot(src.db);
  importSnapshot(dest.db, snapshot, "merge");
  assert.deepEqual(dest.repo.getProgramById(b.id).config.featureIds, [right.id]);
  assert.equal(dest.repo.listExportRecords()[0]?.programId, b.id);
  assert.deepEqual(dest.repo.listExportRecords()[0]?.configSnapshot.featureIds, [right.id]);
  dest.repo.updateProgramConfig(b.id, { notes: "本机" });
  importSnapshot(dest.db, snapshot, "merge");
  assert.equal(dest.repo.getProgramById(b.id).notes, "本机");
  assert.equal(dest.repo.listExportRecords().length, 1);
  const fresh = fixture(t);
  importSnapshot(fresh.db, { ...snapshot, settings: src.repo.getSettings() }, "replace");
  assert.equal(fresh.repo.getSettings().svnRootPath, fresh.svn);
  assert.equal(fresh.repo.getSettings().exportRootPath, fresh.out);
  assert.deepEqual({ ...exportSnapshot(fresh.db), exportedAt: snapshot.exportedAt }, snapshot);
});

it("checks term references even when merge keeps the verified local program", (t) => {
  const { repo, db, file, settings } = fixture(t);
  file("A.zip");
  repo.applyScanResults(scanPrograms(settings).entries);
  const [p] = repo.listPrograms();
  assert.ok(p);
  repo.updateProgramConfig(p.id, { verifyStatus: "verified" });
  const snapshot = exportSnapshot(db);
  const invalid = { ...p, config: { ...p.config, moduleIds: ["customer_common"] } };
  assert.throws(() => importSnapshot(db, { ...snapshot, programs: [invalid] }, "merge"), /维度/u);
});

it("cannot replace the protected common customer through a second ID", (t) => {
  const { db } = fixture(t);
  const snapshot = exportSnapshot(db);
  const invalid = { ...snapshot, dictionaryTerms: [
    { ...snapshot.dictionaryTerms[0], id: "other", enabled: false },
  ] };
  assert.throws(() => importSnapshot(db, invalid, "replace"), /通用/u);
  assert.deepEqual(exportSnapshot(db).dictionaryTerms, snapshot.dictionaryTerms);
});

it("reveals only existing files inside the configured export root", async (t) => {
  const { call, file, repo, svn, out, reveals } = await api(t);
  const source = file("例.zip", "payload");
  await call("scan", "POST");
  const [p] = await call("programs");
  const { record, exportPath } = await call("programs/" + p.id + "/export", "POST");
  const reveal = (id: string, status: number) => call("records/" + id + "/reveal", "POST", {}, status);
  assert.deepEqual(await reveal(record.id, 200), { revealed: true });
  await reveal("missing", 404);
  for (const path of [source, null, out, join(out, "redirect", "例.zip")]) {
    if (path?.includes("redirect")) symlinkSync(svn, join(out, "redirect"), "junction");
    const r = repo.createExportRecord({ programId: p.id, exportPath: path });
    await reveal(r.id, 400);
  }
  const missing = repo.createExportRecord({ programId: p.id, exportPath: join(out, "gone.zip") });
  await reveal(missing.id, 404);
  assert.deepEqual(reveals, [exportPath]);
});

it("treats blank optional filters as omitted on both list endpoints", async (t) => {
  const { call, file } = await api(t);
  file("a.zip");
  await call("scan", "POST");
  const programs = await call("programs");
  await call("records", "POST", { programId: programs[0].id });
  assert.deepEqual(await call("programs?plcModelId=&customerScope=&verifyStatus=&sort=&includeMissing="), programs);
  assert.deepEqual(await call("records?action=&from=&serialNumber="), await call("records"));
});
