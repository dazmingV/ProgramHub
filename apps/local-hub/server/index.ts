import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

import { createLocalHubServer } from "./app.js";
import { Updates } from "./updates.js";
import { openLocalDatabase } from "./db.js";
import { changelogNotes, validateRelease } from "./release.js";

const host = "127.0.0.1";
const parsedPort = Number(process.env.PROGRAM_HUB_PORT ?? "4310");
const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 4310;

const db = openLocalDatabase();
const staticDir = resolve(import.meta.dirname, "../client");
const home = process.env.PROGRAM_HUB_HOME;
const updates = home && process.send ? new Updates(home, resolve(import.meta.dirname, ".."), (folder) =>
  new Promise<void>((done, fail) => process.send!({ folder }, (error) => error ? fail(error) : done()))) : null;
let developmentRelease: { version: string; modifiedAt: string; notes: string } | undefined;
if (!updates) {
  const path = resolve(import.meta.dirname, "../../../../scripts/windows-release.json");
  if (existsSync(path)) {
    const release = validateRelease({ ...JSON.parse(readFileSync(path, "utf8")), publicKey: "" });
    const changelogPath = resolve(import.meta.dirname, "../../../../CHANGELOG.md");
    const notes = existsSync(changelogPath) ? changelogNotes(readFileSync(changelogPath, "utf8"), release.version) : "";
    developmentRelease = { version: release.version, modifiedAt: statSync(path).mtime.toISOString(),
      notes: notes || release.notes };
  }
}
const server = createLocalHubServer({ db, staticDir, ...(updates && { updates }), ...(developmentRelease && { developmentRelease }) });

server.once("close", () => db.close());
process.on("SIGINT", () => server.shutdown());
process.on("SIGTERM", () => server.shutdown());

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(`启动失败：端口 ${port} 已被占用，请先关闭旧的程序中心进程，或设置 PROGRAM_HUB_PORT 更换端口。`);
  } else {
    console.error(`启动失败：${error.message}`);
  }
  db.close();
  process.exit(1);
});

const trial = process.env.PROGRAM_HUB_TRIAL === "1" && updates;
server.listen(trial ? 0 : port, host, () => {
  if (updates && !trial) {
    try { updates.started(); }
    catch (error) { console.error("版本记录写入失败：", error instanceof Error ? error.message : error); }
  }
  const address = server.address();
  if (updates && address && typeof address !== "string") process.send!({ ready: address.port });
  if (trial) return;
  console.log(`ProgramHub 本地版已启动：http://${host}:${port}`);
  console.log(`本地数据库位置：${db.path}`);
});
