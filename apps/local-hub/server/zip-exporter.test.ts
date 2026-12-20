import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { buildRevealCommand, exportProgram, revealFile, revealProgram } from "./exporter.js";
import { HubError } from "./validation.js";
import { fixture } from "./fixture.test-helper.js";
import { scanPrograms } from "./scanner.js";

it("packages clean and complete UTF-8 archives, verifies CRC and freezes SN and tags", async (t) => {
  const { file, repo, svn, settings } = fixture(t);
  const keep = ["程序.hcp", "代码/LD.LD", "2.ST", "3.FB", "4.hcpp", "5.xml", "6.csv"];
  const drop = ["BackUp/old.hcp", "子目录/Simulator/.hidden", "STTemp/a", "a.TMP", "b.datBAK",
    "c.old", ".DS_Store", "Thumbs.db", ".hidden.tmp"];
  for (const path of keep) file("中文工程/" + path);
  for (const path of drop) file("中文工程/" + path, "12345".repeat(1000));
  file("中文工程/.svn/secret");
  symlinkSync(svn, join(svn, "中文工程", "loop"), "junction");
  repo.applyScanResults((await scanPrograms(settings)).entries);
  const [p] = repo.listPrograms();
  assert.ok(p);
  const clean = await exportProgram(settings, p, { repository: repo, serialNumber: "  SN-01 " });
  const full = await exportProgram(settings, p, { repository: repo, cleanMode: false });
  assert.notEqual(full.exportPath, clean.exportPath);
  assert.equal(clean.before.fileCount, keep.length + drop.length);
  assert.equal(clean.after.fileCount, keep.length);
  assert.equal(full.after.fileCount, keep.length + drop.length);
  assert.ok(clean.archiveBytes < full.archiveBytes);
  for (const result of [clean, full]) {
    assert.equal(readFileSync(result.exportPath).readUInt16LE(6), 0x0800);
    if (process.platform === "win32") continue;
    execFileSync("unzip", ["-t", result.exportPath]);
    // macOS 旧版 unzip 在控制台会过滤部分非 ASCII 字节，直接核对落盘名称和内容。
    const dest = result.exportPath + ".unpacked";
    execFileSync("unzip", ["-qq", result.exportPath, "-d", dest]);
    assert.equal(readFileSync(join(dest, "中文工程", "程序.hcp"), "utf8"), "x");
    const list = execFileSync("python3", ["-m", "zipfile", "-l", result.exportPath], { encoding: "utf8" });
    for (const path of keep) assert.ok(list.includes("中文工程/" + path));
    for (const path of drop) assert.equal(list.includes("中文工程/" + path), result === full);
    assert.ok(!list.includes(".svn"));
  }
  repo.updateProgramConfig(p.id, { customerId: "customer_common" });
  const [r] = repo.listExportRecords({ serialNumber: "sn-01" });
  assert.equal(r?.configSnapshot.customerId, null);
  assert.equal(r?.serialNumber, "SN-01");
});

it("copies zip bytes without rewriting or overwriting", async (t) => {
  const { file, repo, settings } = fixture(t);
  const source = file("资料.ZIP", "original");
  repo.applyScanResults((await scanPrograms(settings)).entries);
  const [p] = repo.listPrograms();
  assert.ok(p);
  const result = await exportProgram(settings, p, { repository: repo });
  assert.deepEqual(readFileSync(result.exportPath), readFileSync(source));
  assert.equal(result.record.cleanMode, false);
});

it("rejects escapes, symlinks, invalid SN and SVN writes before creating output", async (t) => {
  const { file, repo, settings, svn, out, root } = fixture(t);
  file("a/x.hcp");
  repo.applyScanResults((await scanPrograms(settings)).entries);
  const [p] = repo.listPrograms();
  assert.ok(p);
  symlinkSync(svn, join(svn, "loop"), "junction");
  symlinkSync(svn, join(root, "redirect"), "junction");
  for (const relativePath of ["../a", join(svn, "a"), "C:\\a", "a\0", "loop/a", "a/../a"]) {
    const bad = { ...p, relativePath };
    await assert.rejects(() => exportProgram(settings, bad, { repository: repo }));
    await assert.rejects(revealProgram(settings, bad));
  }
  for (const exportRootPath of [svn, join(svn, "new"), join(root, "redirect", "new")]) {
    await assert.rejects(() => exportProgram({ ...settings, exportRootPath }, p, { repository: repo }));
  }
  await assert.rejects(() => exportProgram(settings, p, { repository: repo, serialNumber: "a\nb" }));
  assert.equal(existsSync(out), false);
  assert.equal(existsSync(join(svn, "new")), false);
  await assert.rejects(() => exportProgram({ ...settings, cleanExcludePatterns: ["*.hcp"] }, p, { repository: repo }));
  assert.deepEqual(readdirSync(out), []);
  assert.deepEqual(repo.listExportRecords(), []);
});

it("constructs native reveal commands with the path in one argument", () => {
  const path = "A B/中文&程序";
  assert.deepEqual(buildRevealCommand("darwin", path), { command: "open", args: ["-R", path] });
  const winPath = "C:\\A B\\中文,程序&测试.zip";
  assert.deepEqual(buildRevealCommand("win32", winPath), { command: "explorer.exe", args: ['/select,"' + winPath + '"'] });
  assert.throws(() => buildRevealCommand("win32", 'C:\\bad"name'));
  assert.throws(() => buildRevealCommand("linux", path));
});

it("accepts only an unsignalled Explorer exit 1 and quotes the path without a shell", async () => {
  const path = "C:\\工 程\\a,b.zip";
  const result = await revealFile(path, "win32", async (command, args, options) => {
    assert.equal(command, "explorer.exe");
    assert.deepEqual(args, ['/select,"' + path + '"']);
    assert.deepEqual(options, { shell: false, windowsVerbatimArguments: true });
    throw Object.assign(new Error(), { code: 1, signal: null });
  });
  assert.deepEqual(result, { revealed: true });
});

it("still reports launch failures, killed or unexpected exits and macOS exit 1", async () => {
  for (const [platform, error] of [
    ["win32", { code: "ENOENT" }], ["win32", { code: "EACCES" }], ["win32", { code: "1" }],
    ["win32", { code: 1, signal: "SIGTERM" }], ["win32", { code: 1, killed: true }],
    ["win32", { code: 2 }], ["darwin", { code: 1 }],
  ] as const) {
    await assert.rejects(revealFile("file", platform, async () => { throw Object.assign(new Error(), error); }),
      (e) => e instanceof HubError && e.status === 500 && e.message === "无法启动系统文件管理器。");
  }
});

it("does not write through an intermediate link in the configured output path", async (t) => {
  const { file, repo, settings, root } = fixture(t);
  file("a.zip");
  repo.applyScanResults((await scanPrograms(settings)).entries);
  const [p] = repo.listPrograms();
  assert.ok(p);
  mkdirSync(join(root, "outside", "existing"), { recursive: true });
  symlinkSync(join(root, "outside"), join(root, "link"), "junction");
  await assert.rejects(() => exportProgram({ ...settings, exportRootPath: join(root, "link", "existing") },
    p, { repository: repo }), /符号链接/u);
  assert.deepEqual(readdirSync(join(root, "outside", "existing")), []);
});

it("stores compressed suffixes, yields during packaging and records the configuration at dispatch", async (t) => {
  const { file, repo, settings } = fixture(t);
  file("中文/主.hcp", "ld".repeat(10000));
  file("中文/图.PNG", "raw");
  repo.applyScanResults((await scanPrograms(settings)).entries);
  const [p] = repo.listPrograms();
  assert.ok(p);
  const pending = exportProgram(settings, p, { repository: repo });
  repo.updateProgramConfig(p.id, { customerId: "customer_common" });
  const result = await pending;
  assert.equal(result.record.configSnapshot.customerId, null);
  const data = readFileSync(result.exportPath);
  let offset = 0;
  for (const method of [8, 0]) {
    assert.equal(data.readUInt32LE(offset), 0x04034b50);
    assert.equal(data.readUInt16LE(offset + 8), method);
    offset += 30 + data.readUInt16LE(offset + 26) + data.readUInt32LE(offset + 18);
  }
  assert.equal(data.readUInt32LE(offset), 0x02014b50);
});
