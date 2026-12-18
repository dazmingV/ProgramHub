import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { openLocalDatabase } from "./db.js";
import { Repository } from "./repository.js";

export function fixture(t: TestContext) {
  const base = resolve(import.meta.dirname, "../../../.tmp/mvp-verify");
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, "test-"));
  const svn = join(root, "svn");
  const out = join(root, "exports");
  mkdirSync(svn);
  const db = openLocalDatabase(":memory:");
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const repo = new Repository(db);
  const settings = repo.updateSettings({ svnRootPath: svn, exportRootPath: out });
  function file(path: string, data = "x") {
    const target = join(svn, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
    return target;
  }
  return { root, svn, out, file, repo, settings, db };
}
