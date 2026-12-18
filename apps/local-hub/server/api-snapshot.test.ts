import assert from "node:assert/strict";
import { readdirSync, symlinkSync } from "node:fs";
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
  assert.equal((await call("dictionaries")).length, 47);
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

it("round-trips replace into a fresh database, merges independent IDs and keeps verified edits", async (t) => {
  const src = fixture(t);
  const dest = fixture(t);
  for (const ctx of [src, dest]) {
    ctx.file("H5U/工程/x.hcp");
    ctx.repo.seedDefaultDictionaryTerms();
    ctx.repo.applyScanResults((await scanPrograms(ctx.settings)).entries);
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

it("checks term references even when merge keeps the verified local program", async (t) => {
  const { repo, db, file, settings } = fixture(t);
  file("A.zip");
  repo.applyScanResults((await scanPrograms(settings)).entries);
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

it("backfills a scan made before dictionary seeding and keeps verified programs and SN history", async (t) => {
  const { file, call } = await api(t);
  file("Easy521_ASH_1-2T/伺服摆布汇川阀岛/主.hcp");
  file("Easy521_ASH_1-2T/已确认.zip");
  await call("scan", "POST");
  const [project, archive] = await call("programs?sort=name_asc");
  const filter = "programs?plcModelId=plc_easy521";
  assert.equal((await call("programs?keyword=Easy521")).length, 2);
  assert.deepEqual(await call(filter), []);
  const verified = await call("programs/" + archive.id, "PUT", { verifyStatus: "verified", notes: "保持空配置" });
  const record = await call("records", "POST", { programId: project.id, serialNumber: "BEFORE" });
  const seed = await call("dictionaries/seed", "POST");
  const rows = await call(filter);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, project.id);
  assert.equal(rows[0].verifyStatus, "auto");
  assert.deepEqual(rows[0].config, {
    plcModelId: "plc_easy521", machineSeriesId: "series_ash", tubeCountId: "tube_1_2t",
    customerId: null, featureIds: ["feat_swing"], moduleIds: ["mod_valve"],
  });
  assert.equal(seed.supplemented, 1);
  assert.equal((await call("dictionaries/seed", "POST")).supplemented, 0);
  assert.deepEqual(await call("programs/" + archive.id), verified);
  assert.deepEqual(await call("records"), [record]);
  assert.deepEqual(await call(filter), rows);
});

it("re-extracts only missing labels with the current dictionary and never overwrites existing choices", async (t) => {
  const { file, call } = await api(t);
  file("Easy521_伺服摆布_新功能_现场甲.zip");
  await call("dictionaries/seed", "POST");
  await call("scan", "POST");
  const [p] = await call("programs");
  await call("programs/" + p.id, "PUT", {
    plcModelId: "plc_easy320", featureIds: ["feat_zero", "feat_swing"], notes: "手工型号",
  });
  const feature = await call("dictionaries", "POST", { kind: "feature", canonicalName: "新功能", id: "new_feature" });
  const customer = await call("dictionaries", "POST", { kind: "customer", canonicalName: "现场甲" });
  await call("dictionaries", "POST", { kind: "module", canonicalName: "现场甲", enabled: false });
  assert.equal((await call("programs/reextract", "POST")).supplemented, 1);
  const [after] = await call("programs");
  assert.deepEqual(after.config, { ...p.config, plcModelId: "plc_easy320",
    customerId: customer.id, featureIds: ["feat_swing", "feat_zero", feature.id] });
  assert.equal(after.notes, "手工型号");
  assert.equal(after.lastScannedAt, p.lastScannedAt);
  assert.equal((await call("programs/reextract", "POST")).supplemented, 0);
  assert.deepEqual(await call("programs"), [after]);
});

it("skips missing programs and backfills on a repeated seed even with no new terms", async (t) => {
  const { file, call } = await api(t);
  file("Easy521/工程.zip");
  await call("scan", "POST");
  await call("settings", "PUT", { ignoredDirs: ["Easy521"] });
  await call("scan", "POST");
  const before = await call("programs?includeMissing=true");
  assert.equal(before[0].availability, "missing");
  assert.equal((await call("dictionaries/seed", "POST")).supplemented, 0);
  assert.equal((await call("programs/reextract", "POST")).supplemented, 0);
  assert.deepEqual(await call("programs?includeMissing=true"), before);
  await call("settings", "PUT", { ignoredDirs: [] });
  await call("scan", "POST");
  const seed = await call("dictionaries/seed", "POST");
  assert.equal(seed.added, 0);
  assert.equal(seed.supplemented, 1);
  assert.equal((await call("programs?plcModelId=plc_easy521")).length, 1);
});

it("persists shallow scan results, refreshes changes and bypasses cache on full scan", async (t) => {
  const { file, call, repo, settings, svn, db } = await api(t);
  file("A/main.hcp");
  file("A/src/x");
  file("B.zip");
  symlinkSync(svn, join(svn, "A/src/link"), "junction");
  await call("scan", "POST", { full: "yes" }, 400);
  assert.equal((await call("scan", "POST")).reused, 0);
  const old = repo.listPrograms();
  const warm = await call("scan", "POST");
  assert.equal(warm.reused, 2);
  assert.equal(warm.skippedSymlinks, 1);
  assert.deepEqual(repo.listPrograms(), old);
  assert.deepEqual(await call("settings"), settings);
  file("A/src/x", "deep");
  assert.equal((await call("scan", "POST")).reused, 2);
  assert.equal((await call("scan", "POST", { full: true })).reused, 0);
  assert.equal(repo.listPrograms()[0]?.sizeBytes, 5);
  file("A/main.hcp", "changed");
  file("A/src/y");
  file("B.zip", "zip");
  assert.equal((await call("scan", "POST")).reused, 0);
  assert.equal(repo.listPrograms()[0]?.fileCount, 3);
  assert.equal(repo.listPrograms()[1]?.sizeBytes, 3);
  repo.updateSettings({ ignoredDirs: ["A/src"] });
  assert.equal((await call("scan", "POST")).reused, 0);
  assert.equal(repo.listPrograms()[0]?.fileCount, 1);
  importSnapshot(db, exportSnapshot(db), "replace");
  assert.equal((await call("scan", "POST")).reused, 0);
});

it("keeps indexed filters and strict buckets consistent across edits, deletes, scans and snapshot imports", async (t) => {
  const { call, file, repo, db } = await api(t);
  const checkList = async () => assert.deepEqual(await call("programs?includeMissing=true&sort=name_asc"),
    repo.listPrograms());
  file("A.hcp.zip");
  await call("scan", "POST");
  await checkList();
  const [p] = repo.listPrograms();
  assert.ok(p);
  repo.seedDefaultDictionaryTerms();
  const term = repo.createDictionaryTerm({ kind: "feature", canonicalName: "特殊功能" });
  const config = { plcModelId: "plc_easy521", machineSeriesId: "series_ash", tubeCountId: "tube_1t",
    customerId: "customer_common", featureIds: [term.id, "feat_zero"], moduleIds: [] };
  const match = () => call("programs/match", "POST", { ...config, featureIds: ["feat_zero", term.id, term.id] });
  assert.deepEqual((await match()).items, []);
  repo.updateProgramConfig(p.id, { config, verifyStatus: "verified" });
  const direct = repo.getProgramById(p.id);
  assert.deepEqual((await match()).items, [direct]);
  assert.deepEqual(await call("programs?keyword=特殊功能&customerId=customer_common"), [direct]);
  const snapshot = exportSnapshot(db);
  repo.updateDictionaryTerm(term.id, { canonicalName: "新功能" });
  assert.deepEqual(await call("programs?keyword=特殊功能"), []);
  assert.deepEqual(await call("programs?keyword=新功能&verifyStatus=verified"), [direct]);
  repo.updateProgramConfig(p.id, { featureIds: [] });
  assert.deepEqual((await match()).items, []);
  repo.deleteDictionaryTerm(term.id);
  await checkList();
  repo.applyScanResults([]);
  assert.deepEqual(await call("programs"), []);
  await checkList();
  importSnapshot(db, snapshot, "replace");
  assert.deepEqual((await match()).items, [direct]);
  assert.deepEqual(await call("programs?keyword=特殊功能"), [direct]);
  const stats = (await call("health")).stats;
  assert.deepEqual([stats.availablePrograms, stats.pendingVerifyPrograms], [1, 0]);
  assert.throws(() => repo.getExportRecordById("unknown"), /不存在/u);
});

it("applies literal SN, Unicode, date and action filters before stable pagination", async (t) => {
  const { call, repo, file } = await api(t);
  file("a.zip");
  await call("scan", "POST");
  const [p] = repo.listPrograms();
  assert.ok(p);
  const r = repo.createExportRecord({ programId: p.id, serialNumber: "AB%_É", notes: "备注" });
  for (const id of ["z", "b", "a"]) repo.insertRecord({ ...r, id, action: "reveal",
    createdAt: id === "z" ? "2025-01-01T01:00:00+08:00" : "2024-12-31T22:00:00.000Z" });
  const path = "records?serialNumber=" + encodeURIComponent("b%_é") + "&keyword=备注&action=reveal&to=2024-12-31";
  assert.deepEqual((await call(path)).map((x: { id: string }) => x.id), ["a", "b", "z"]);
  assert.deepEqual(await call(path + "&limit=1&offset=1"), [repo.getExportRecordById("b")]);
  assert.deepEqual(await call("records?limit=0"), []);
  for (const q of ["limit=-1", "offset=1.5", "limit=no", "from=2026-02-01&to=2025-01-01"]) {
    await call("records?" + q, "GET", undefined, 400);
  }
});

it("isolates queued export failures and preserves ASCII SN wildcard characters", async (t) => {
  const { call, repo, file, out } = await api(t);
  file("A/a.hcp");
  await call("scan", "POST");
  const [p] = repo.listPrograms();
  assert.ok(p);
  const route = "programs/" + p.id + "/export";
  repo.updateSettings({ cleanExcludePatterns: ["*.hcp"] });
  const [, result] = await Promise.all([
    call(route, "POST", { cleanMode: true }, 400),
    call(route, "POST", { cleanMode: false, serialNumber: "SN!%_1" }),
  ]);
  assert.equal(result.after.fileCount, 1);
  assert.equal((await call("records?serialNumber=sn!%25_1")).length, 1);
  assert.deepEqual(await call("records?serialNumber=sn%251"), []);
  assert.equal(repo.listExportRecords().length, 1);
  assert.equal(readdirSync(out).length, 1);
  repo.createExportRecord({ programId: p.id, serialNumber: "Été" });
  assert.equal((await call("records?serialNumber=été")).length, 1);
});

it("applies customer folder rules during scan, reextract and snapshot sync, and validates customer targets", async (t) => {
  const { call, file, repo, settings, db } = await api(t);
  file("Easy320/江苏华峰/工程/a.hcp");
  file("Easy320/普通工程/a.hcp");
  const term = await call("dictionaries", "POST", { kind: "customer", canonicalName: "江苏华峰" });
  const feature = await call("dictionaries", "POST", { kind: "feature", canonicalName: "临时功能" });
  await call("settings", "PUT", { customerFolderRules: [{ pattern: "江苏华峰", customerId: feature.id, enabled: true }] }, 400);
  await call("settings", "PUT", { customerFolderRules: [{ pattern: "", customerId: term.id, enabled: true }] }, 400);
  await call("settings", "PUT", { customerFolderRules: [{ pattern: "江苏华峰", customerId: term.id, enabled: true }] });
  assert.deepEqual((await call("settings")).customerFolderRules,
    [{ pattern: "江苏华峰", customerId: term.id, enabled: true }]);
  await call("scan", "POST");
  const programs = repo.listPrograms();
  const matched = programs.find((p) => p.relativePath.includes("江苏华峰"));
  const normal = programs.find((p) => p.relativePath.includes("普通工程"));
  assert.equal(matched?.config.customerId, term.id);
  assert.equal(normal?.config.customerId, null);
  // 新规则对已入库程序可由「重新初筛」补标，仅补空白客户。
  repo.updateSettings({ customerFolderRules: [{ pattern: "普通工程", customerId: term.id, enabled: true }] });
  const { supplemented } = repo.reextractPrograms();
  assert.ok(supplemented >= 1);
  assert.equal(repo.getProgramById(normal!.id).config.customerId, term.id);
  // 快照导出带入规则，旧快照缺省字段可以导入。
  const snapshot = exportSnapshot(db);
  assert.deepEqual(snapshot.settings.customerFolderRules, repo.getSettings().customerFolderRules);
  const dest = fixture(t);
  importSnapshot(dest.db, snapshot, "merge");
  assert.deepEqual(dest.repo.getSettings().customerFolderRules, repo.getSettings().customerFolderRules);
  const oldSettings = Object.fromEntries(Object.entries(snapshot.settings)
    .filter(([key]) => key !== "customerFolderRules"));
  assert.doesNotThrow(() => importSnapshot(dest.db, { ...snapshot, settings: oldSettings }, "merge"));
  assert.deepEqual(dest.repo.getSettings().customerFolderRules, []);
  void settings;
});

it("discovers customers without rules, reuses their IDs and fills existing blank labels", async (t) => {
  const { call, file, repo, db } = await api(t);
  const folder = "Easy320/江苏华峰";
  file(folder + "/江苏华峰easy320（UFH_1-2T）＋485阀/主.hcp");
  file(folder + "/另一个版本.zip");
  await call("scan", "POST");
  const customer = repo.listDictionaryTerms().find((term) => term.canonicalName === "江苏华峰");
  assert.ok(customer);
  assert.equal(customer.kind, "customer");
  const filter = "programs?customerScope=selected_only&customerId=" + customer.id;
  assert.equal((await call(filter)).length, 2);
  const [first, second] = repo.listPrograms();
  assert.ok(first && second);
  repo.updateProgramConfig(first.id, { customerId: null, notes: "保留备注" });
  repo.updateProgramConfig(second.id, { customerId: "customer_common" });
  const saved = repo.createExportRecord({ programId: first.id });
  await call("scan", "POST");
  assert.equal(repo.getProgramById(first.id).config.customerId, customer.id);
  assert.equal(repo.getProgramById(first.id).notes, "保留备注");
  assert.equal(repo.getProgramById(second.id).config.customerId, "customer_common");
  assert.deepEqual(repo.getExportRecordById(saved.id), saved);
  assert.equal((await call(filter)).length, 1);
  repo.updateProgramConfig(first.id, { customerId: null });
  repo.deleteDictionaryTerm(customer.id);
  assert.equal((await call("programs/reextract", "POST")).supplemented, 1);
  assert.equal((await call("programs/reextract", "POST")).supplemented, 0);
  const customers = repo.listDictionaryTerms().filter((term) => term.canonicalName === "江苏华峰");
  assert.equal(customers.length, 1);
  const dest = fixture(t);
  importSnapshot(dest.db, exportSnapshot(db), "replace");
  assert.equal(dest.repo.getProgramById(first.id).config.customerId, customers[0]?.id);
});

it("respects aliases, disabled customers, explicit rules and legacy protected programs", async (t) => {
  const { call, file, repo } = await api(t);
  const customer = repo.createDictionaryTerm({ kind: "customer", canonicalName: "甲方", aliases: ["广东甲厂"] });
  repo.createDictionaryTerm({ kind: "customer", canonicalName: "江苏乙厂", enabled: false });
  repo.updateSettings({ customerFolderRules: [{ pattern: "河北丙厂", customerId: customer.id, enabled: true }] });
  for (const name of ["广东甲厂", "江苏乙厂", "河北丙厂"]) file("Easy521/" + name + "/程序.zip");
  await call("scan", "POST");
  const rows = repo.listPrograms();
  for (const p of rows) assert.equal(p.config.customerId, p.relativePath.includes("江苏乙厂") ? null : customer.id);
  const [p] = rows;
  assert.ok(p);
  repo.updateProgramConfig(p.id, { customerId: null, verifyStatus: "verified" });
  await call("scan", "POST");
  await call("programs/reextract", "POST");
  assert.equal(repo.getProgramById(p.id).config.customerId, null);
  assert.equal(repo.listDictionaryTerms().filter((term) => term.kind === "customer").length, 3);
});

it("uses newly inferred names in the same batch independent of path order", async (t) => {
  const { call, file } = await api(t);
  file("A/ASH_江苏华峰_1T.zip");
  file("Z/江苏华峰/工程/main.hcp");
  await call("scan", "POST");
  const [one, two] = await call("programs");
  assert.ok(one.config.customerId);
  assert.equal(one.config.customerId, two.config.customerId);
  assert.equal((await call("programs/reextract", "POST")).supplemented, 0);
});
