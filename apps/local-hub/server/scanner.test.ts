import assert from "node:assert/strict";
import { renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { fixture } from "./fixture.test-helper.js";
import { scanPrograms } from "./scanner.js";

it("stops discovery at HCP, counts nested files, skips metadata, ignored paths and links", async (t) => {
  const { file, svn, settings } = fixture(t);
  for (const path of ["A/a.HcP", "A/BackUP/sub.hcp", "A/Simulator/sub.zip", "A/.svn/x",
    "A/Thumbs.db", ".git/x.zip", ".svn/x.zip", "资料/a.zip", "B/跳过/x.zip", "B/资料/b.ZIP"]) file(path);
  file("empty.zip", "");
  symlinkSync(svn, join(svn, "A", "loop"), "junction");
  symlinkSync(svn, join(svn, "link"), "junction");
  const scan = await scanPrograms({ ...settings, ignoredDirs: ["资料", "B\\跳过"] });
  assert.equal(scan.skippedSymlinks, 2);
  assert.equal(scan.skippedIgnoredDirs, 2);
  assert.deepEqual(scan.entries.map((p) => [p.relativePath, p.kind, p.fileCount, p.sizeBytes]),
    [["A", "hcp_dir", 3, 3], ["B/资料/b.ZIP", "zip_file", 1, 1]]);
});

it("seeds only once, preserves verified fields on rescan, disappearance and recovery", async (t) => {
  const { file, repo, settings, root, svn } = fixture(t);
  file("Easy521/标准/a.hcp");
  assert.equal(repo.seedDefaultDictionaryTerms().added, 44);
  assert.equal(repo.seedDefaultDictionaryTerms().added, 0);
  const run = async () => repo.applyScanResults((await scanPrograms(settings)).entries);
  assert.equal((await run()).added, 1);
  const [p] = repo.listPrograms();
  assert.ok(p && p.verifyStatus === "auto" && p.config.plcModelId === "plc_easy521");
  const config = { plcModelId: "plc_h3u", customerId: null, machineSeriesId: "series_ash",
    tubeCountId: "tube_1t", featureIds: ["feat_zero"], moduleIds: ["mod_etc"] };
  repo.updateProgramConfig(p.id, { config, notes: "现场", verifyStatus: "verified" });
  file("Easy521/标准/2.st");
  assert.equal((await run()).updated, 1);
  assert.equal(repo.getProgramById(p.id).fileCount, 2);
  renameSync(join(svn, "Easy521"), join(root, "away"));
  assert.equal((await run()).missing, 1);
  assert.equal(repo.getProgramById(p.id).availability, "missing");
  renameSync(join(root, "away"), join(svn, "Easy521"));
  assert.equal((await run()).updated, 1);
  const restored = repo.getProgramById(p.id);
  assert.deepEqual(restored.config, config);
  assert.deepEqual([restored.notes, restored.verifyStatus, restored.availability], ["现场", "verified", "available"]);
  assert.throws(() => repo.updateProgramConfig(p.id, { moduleIds: ["feat_zero"] }), /维度/u);
  assert.throws(() => repo.deleteDictionaryTerm("feat_zero"), /引用/u);
  assert.deepEqual(repo.getProgramById(p.id), restored);
});

it("rolls back duplicate normalized paths and invalid settings", async (t) => {
  const { file, repo, settings } = fixture(t);
  file("x.zip");
  const [p] = (await scanPrograms(settings)).entries;
  assert.ok(p);
  assert.throws(() => repo.applyScanResults([{ ...p, relativePath: "é.zip" },
    { ...p, relativePath: "e\u0301.zip" }]), /重复/u);
  assert.deepEqual(repo.listPrograms(), []);
  assert.throws(() => repo.updateSettings({ ignoredDirs: ["../x"] }));
  assert.throws(() => repo.updateSettings({ cleanExcludePatterns: [2] }));
  assert.deepEqual(repo.getSettings(), settings);
});

it("recounts removed nested files on deep scan and invalidates the cache across roots", async (t) => {
  const { settings, file, root, svn } = fixture(t);
  file("A/a.hcp");
  const nested = file("A/src/old.st");
  const other = fixture(t);
  other.file("A/a.hcp");
  const first = await scanPrograms(settings);
  assert.equal(first.entries[0]?.fileCount, 2);
  renameSync(nested, join(root, "removed"));
  const full = await scanPrograms(settings);
  assert.equal(full.entries[0]?.fileCount, 1);
  assert.deepEqual((await scanPrograms(settings, full.cache)).entries, full.entries);
  assert.equal((await scanPrograms(other.settings, full.cache)).reused, 0);
  renameSync(join(svn, "A/a.hcp"), join(svn, "A/a.ZIP"));
  const changed = await scanPrograms(settings, full.cache);
  assert.equal(changed.entries[0]?.kind, "zip_file");
  assert.equal(changed.reused, 0);
});
