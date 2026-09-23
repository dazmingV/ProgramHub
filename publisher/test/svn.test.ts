import assert from "node:assert/strict";
import test from "node:test";

import { isPublisherError } from "../src/errors.js";
import { assertWorkingCopyClean, parseSvnInfoXml, parseSvnStatusXml } from "../src/svn.js";

const INFO_XML = `<?xml version="1.0" encoding="UTF-8"?>
<info>
<entry path="." revision="42" kind="dir">
<url>https://svn.example.com/programs/trunk</url>
<repository>
<root>https://svn.example.com/programs</root>
</repository>
</entry>
</info>`;

test("parses svn info xml", () => {
  const info = parseSvnInfoXml(INFO_XML);
  assert.equal(info.revision, "42");
  assert.equal(info.repositoryRootUrl, "https://svn.example.com/programs");
});

test("parses svn status xml with tree conflicts", () => {
  const xml = `<?xml version="1.0"?>
<status>
<target path=".">
<entry path="ok.zip"><wc-status props="none" item="normal"></wc-status></entry>
<entry path="mod.zip"><wc-status props="none" item="modified"></wc-status></entry>
<entry path="conflict.zip"><wc-status props="none" item="conflicted" tree-conflicted="true"></wc-status></entry>
<entry path="new.zip"><wc-status props="none" item="unversioned"></wc-status></entry>
<entry path="missing.zip"><wc-status props="none" item="missing"></wc-status></entry>
</target>
</status>`;
  const entries = parseSvnStatusXml(xml);
  assert.equal(entries.length, 5);
  const conflict = entries.find((entry) => entry.path === "conflict.zip");
  assert.equal(conflict?.item, "conflicted");
  assert.equal(conflict?.treeConflicted, true);
});

test("clean working copy passes the gate", () => {
  assert.doesNotThrow(() =>
    assertWorkingCopyClean([{ path: "ok.zip", item: "normal", props: "none", treeConflicted: false }]),
  );
});

test("any local change blocks publishing with reasons", () => {
  try {
    assertWorkingCopyClean([
      { path: "mod.zip", item: "modified", props: "none", treeConflicted: false },
      { path: "new.zip", item: "unversioned", props: "none", treeConflicted: false },
    ]);
    assert.fail("should have thrown");
  } catch (error: unknown) {
    assert.ok(isPublisherError(error) && error.code === "working_copy_not_clean");
    assert.match((error as Error).message, /本地修改/);
    assert.match((error as Error).message, /未版本化/);
  }
});
