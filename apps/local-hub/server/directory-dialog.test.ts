import assert from "node:assert/strict";
import { it } from "node:test";

import { chooseDirectory } from "./directory-dialog.js";

it("opens the Windows folder dialog on an STA thread and returns a normalized absolute path", async () => {
  const result = await chooseDirectory("svn", "win32", async (command, args, options) => {
    assert.equal(command, "powershell.exe");
    assert.ok(args.includes("-STA"));
    assert.match(args.at(-1) ?? "", /FolderBrowserDialog/u);
    assert.match(args.at(-1) ?? "", /选择 SVN 根目录/u);
    assert.equal(options.windowsHide, true);
    return { stdout: "G:\\Company\\中文工程\r\n" };
  });
  assert.deepEqual(result, { path: "G:\\Company\\中文工程" });
});

it("keeps cancellation empty and validates selected paths", async () => {
  assert.deepEqual(await chooseDirectory("export", "win32", async () => ({ stdout: "" })), { path: null });
  await assert.rejects(chooseDirectory("svn", "win32", async () => ({ stdout: "relative\\path\r\n" })),
    /有效的本地绝对目录/u);
});

it("uses macOS folder selection and treats cancel as no change", async () => {
  const result = await chooseDirectory("export", "darwin", async (command, args) => {
    assert.equal(command, "osascript");
    assert.match(args[1] ?? "", /choose folder/u);
    assert.match(args[1] ?? "", /选择导出目录/u);
    assert.match(args[1] ?? "", /error number -128/u);
    return { stdout: "" };
  });
  assert.deepEqual(result, { path: null });
  await assert.rejects(chooseDirectory("bad"), /选项值不合法/u);
  await assert.rejects(chooseDirectory("svn", "linux"), /仅支持/u);
});
