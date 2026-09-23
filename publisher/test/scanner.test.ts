import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { scanWorkingCopy } from "../src/scanner.js";

const withFixture = async (run: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "program-hub-scan-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

test("scans nested zip files with hashes and sorted paths", async () => {
  await withFixture(async (root) => {
    await mkdir(join(root, "sub"), { recursive: true });
    await writeFile(join(root, "b.zip"), "b-content");
    await writeFile(join(root, "sub", "a.zip"), "a-content");
    const result = await scanWorkingCopy(root);
    assert.deepEqual(result.files.map((file) => file.path), ["b.zip", "sub/a.zip"]);
    assert.equal(result.files[0]?.sha256.length, 64);
    assert.ok(result.files.every((file) => file.sizeBytes > 0));
    assert.ok(result.files.every((file) => !Number.isNaN(Date.parse(file.sourceTime))));
    assert.equal(result.skippedNonZip, 0);
  });
});

test("skips non-zip files with a count", async () => {
  await withFixture(async (root) => {
    await mkdir(join(root, "docs"), { recursive: true });
    await writeFile(join(root, "a.zip"), "content");
    await writeFile(join(root, "readme.txt"), "docs");
    await writeFile(join(root, "docs", "manual.pdf"), "pdf");
    const result = await scanWorkingCopy(root);
    assert.deepEqual(result.files.map((file) => file.path), ["a.zip"]);
    assert.equal(result.skippedNonZip, 2);
  });
});

test("rejects symbolic links", async () => {
  await withFixture(async (root) => {
    await writeFile(join(root, "target.zip"), "content");
    await symlink(join(root, "target.zip"), join(root, "link.zip"));
    await assert.rejects(() => scanWorkingCopy(root), /符号链接/);
  });
});

test("rejects windows-forbidden path segments", async () => {
  await withFixture(async (root) => {
    await mkdir(join(root, "bad<dir>"), { recursive: true });
    await writeFile(join(root, "bad<dir>", "a.zip"), "content");
    await assert.rejects(() => scanWorkingCopy(root), /Windows 禁用字符/);
  });
});
