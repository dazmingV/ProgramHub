import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { createLocalHubServer } from "./app.js";
import { fixture } from "./fixture.test-helper.js";
import { changelogNotes, manifestMessage, newer, parseManifest, unpackRelease, validateRelease } from "./release.js";
import { checkDestination, readVersionHistory, Updates } from "./updates.js";
import { writeZip } from "./zip.js";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function bundle(t: TestContext, key = "") {
  const ctx = fixture(t);
  const current = { version: "1.0.0", publicKey: key, notes: "" };
  const release = { ...current, version: "1.1.0", notes: "新版" };
  const prefix = "ProgramHub/";
  ctx.file(prefix + "app/release.json", JSON.stringify(release));
  ctx.file(prefix + "app/client/index.html", '<script src="/assets/page.js"></script>');
  for (const path of ["app/client/assets/page.js", "app/server/index.js", "app/server/zip-worker.js",
    "app/package.json", "runtime/node.exe", "app/node_modules/@program-hub/core/index.js"]) ctx.file(prefix + path);
  const path = join(ctx.root, "package.zip");
  const fd = openSync(path, "wx");
  try { writeZip(fd, join(ctx.svn, prefix)); } finally { closeSync(fd); }
  const zip = readFileSync(path);
  const info = { version: release.version, notes: release.notes, sha256: digest(zip) };
  return { ...ctx, current, release, zip, info };
}

it("reads only the matching release section from the changelog", () => {
  const markdown = "# 更新日志\n\n## 未发布\n\n- 后续内容\n\n## v1.0.6 · 2026-12-24\n\n- 第一条\n- 第二条\n\n## v1.0.5 · 2026-12-24\n\n- 旧版\n";
  assert.equal(changelogNotes(markdown, "1.0.6"), "- 第一条\n- 第二条");
  assert.equal(changelogNotes(markdown, "1.0.5"), "- 旧版");
  assert.equal(changelogNotes(markdown, "1.0.4"), "");
});

it("orders numeric versions, rejects downgrades, tampering and unsafe update paths", (t) => {
  assert.ok(newer("1.10.0", "1.9.9"));
  assert.throws(() => validateRelease({ version: "../bad", notes: "", publicKey: "" }));
  const { zip, info, out, root, current, release, svn, file } = bundle(t);
  assert.throws(() => unpackRelease(zip, out, current, "a".repeat(64)), /校验码/u);
  assert.throws(() => unpackRelease(zip, out, release, info.sha256), /更新的/u);
  const malicious = Buffer.from(zip);
  malicious.write("../", malicious.indexOf("ProgramHub/app/client/assets/page.js") + "ProgramHub/".length);
  assert.throws(() => unpackRelease(malicious, out, current, digest(malicious)), /非法路径/u);
  assert.throws(() => checkDestination(svn, svn));
  file(".svn/entries");
  assert.throws(() => checkDestination(join(svn, "sub"), ""));
  assert.equal(existsSync(out), false);
  assert.deepEqual(unpackRelease(zip, out, current, ""), release);
  assert.deepEqual(unpackRelease(zip, join(root, "rollback"), { ...current, version: "1.2.0" }, "", true), release);
  assert.throws(() => unpackRelease(zip, join(root, "wrong-rollback"), current, "", true), /回退包/u);
  assert.throws(() => unpackRelease(Buffer.from("bad"), join(root, "too-small"), current, ""), /不是有效的 ZIP 升级包/u);
});

it("pins the publisher for both the manifest and offline ZIP", (t) => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ format: "pem", type: "spki" }).toString();
  const { zip, info, out, current, release } = bundle(t, key);
  const manifest = { ...info, signature: sign(null, manifestMessage(info), privateKey).toString("base64") };
  assert.deepEqual(parseManifest(manifest, key), info);
  assert.throws(() => parseManifest({ ...manifest, notes: "changed" }, key));
  assert.throws(() => unpackRelease(zip, out, current, info.sha256), /签名/u);
  const signature = sign(null, zip, privateKey).toString("base64");
  zip.writeUInt16LE(signature.length, zip.length - 2);
  const signed = Buffer.concat([zip, Buffer.from(signature)]);
  const modified = Buffer.from(signed);
  modified[0] = 1;
  assert.throws(() => unpackRelease(modified, out, current, ""), /签名/u);
  assert.deepEqual(unpackRelease(signed, out, current, ""), release);
});

it("checks a local share, requires same-origin confirmation and keeps the old service on failure", async (t) => {
  const { db, root, zip, current, info } = bundle(t);
  const source = join(root, "shared");
  const home = join(root, "home");
  mkdirSync(home);
  mkdirSync(source);
  writeFileSync(join(home, "release.json"), JSON.stringify(current));
  const config = join(home, "更新目录.txt");
  writeFileSync(config, "");
  const activated: string[] = [];
  const updates = new Updates(home, home, async (id) => { activated.push(id); });
  const server = createLocalHubServer({ db, updates });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.shutdown());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const base = origin + "/api/updates";
  assert.deepEqual(await (await fetch(base)).json(), { configured: false, history: { current: "", versions: [] }, notes: "" });
  writeFileSync(config, source);
  assert.equal((await fetch(base)).status, 400);
  writeFileSync(join(source, "latest.json"), JSON.stringify(info));
  writeFileSync(join(source, "ProgramHub-v1.1.0-Windows-x64.zip"), zip);
  assert.equal((await (await fetch(base)).json()).latest.version, "1.1.0");
  const apply = (headers: Record<string, string>) => fetch(base + "/apply", { method: "POST", headers });
  const confirmed = { origin, "x-confirm-update": "yes", "x-package-version": info.version };
  assert.equal((await apply({ origin })).status, 400);
  assert.equal((await apply({ ...confirmed, origin: "https://example.org" })).status, 400);
  assert.deepEqual(activated, []);
  const response = await apply(confirmed);
  assert.deepEqual(await response.json(), { version: info.version });
  await server.shutdown();
  assert.equal(activated.length, 1);
  assert.equal(server.listening, false);
});

it("verifies a ZIP in source development mode without changing the project", async (t) => {
  const { db, root, zip } = bundle(t);
  const before = readdirSync(root).sort();
  const server = createLocalHubServer({ db, developmentRelease: {
    version: "1.0.0", modifiedAt: "2026-12-24T00:00:00.000Z", notes: "当前版本",
  } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.shutdown());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const url = origin + "/api/updates/verify";
  assert.equal((await fetch(url, { method: "POST", body: zip })).status, 400);
  const response = await fetch(url, { method: "POST", body: zip,
    headers: { origin, "x-confirm-update": "yes", "content-type": "application/octet-stream" } });
  assert.deepEqual(await response.json(), { verified: true, version: "1.1.0", notes: "新版" });
  const wrongRollback = await fetch(url, { method: "POST", body: zip,
    headers: { origin, "x-confirm-update": "yes", "x-package-rollback": "yes", "content-type": "application/octet-stream" } });
  assert.equal(wrongRollback.status, 400);
  assert.match((await wrongRollback.json()).error, /回退包/u);
  assert.deepEqual(readdirSync(root).sort(), before);
});

it("accepts a trusted local ZIP without requiring a manual checksum", async (t) => {
  const { db, root, zip, current, info } = bundle(t);
  const home = join(root, "home");
  mkdirSync(home);
  writeFileSync(join(home, "release.json"), JSON.stringify(current));
  writeFileSync(join(home, "更新目录.txt"), "");
  const activated: string[] = [];
  const updates = new Updates(home, home, async (id) => { activated.push(id); });
  const server = createLocalHubServer({ db, updates });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.shutdown());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const response = await fetch(origin + "/api/updates/apply", {
    method: "POST", body: zip,
    headers: { origin, "x-confirm-update": "yes", "content-type": "application/octet-stream" },
  });
  assert.deepEqual(await response.json(), { version: info.version });
  await server.shutdown();
  assert.equal(activated.length, 1);
});

it("records activated versions and rolls back to a retained directory", async (t) => {
  const { db, root, current, release } = bundle(t);
  const home = join(root, "home");
  const baseApp = join(home, "app");
  mkdirSync(baseApp, { recursive: true });
  writeFileSync(join(baseApp, "release.json"), JSON.stringify(current));
  writeFileSync(join(home, "更新目录.txt"), "");
  const base = new Updates(home, baseApp, async () => {});
  base.started();
  assert.deepEqual(readVersionHistory(home), {
    current: "", versions: [{ id: "", version: current.version, activatedAt: readVersionHistory(home).versions[0]!.activatedAt }],
  });
  const id = "version-123e4567-e89b-42d3-a456-426614174000";
  const app = join(home, id, "app");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "release.json"), JSON.stringify(release));
  const activated: string[] = [];
  const newerService = new Updates(home, app, async (folder) => { activated.push(folder); });
  newerService.started();
  const history = readVersionHistory(home);
  assert.equal(history.current, id);
  assert.deepEqual(history.versions.map((entry) => [entry.id, entry.version]),
    [["", current.version], [id, release.version]]);
  const server = createLocalHubServer({ db, updates: newerService });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.shutdown());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const endpoint = origin + "/api/updates/rollback";
  const denied = await fetch(endpoint, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ id: "", confirm: true }) });
  assert.equal(denied.status, 400);
  const response = await fetch(endpoint, { method: "POST",
    headers: { origin, "x-confirm-update": "yes", "content-type": "application/json" },
    body: JSON.stringify({ id: "", confirm: true }) });
  assert.deepEqual(await response.json(), { version: current.version, rollback: true });
  await server.shutdown();
  assert.equal(activated.length, 1);
  assert.match(activated[0]!, /^version-[a-f0-9-]{36}$/u);
  const rollbackApp = join(home, activated[0]!, "app");
  assert.equal(JSON.parse(readFileSync(join(rollbackApp, "release.json"), "utf8")).version, current.version);
  const rolledBack = new Updates(home, rollbackApp, async () => {});
  rolledBack.started();
  assert.equal(readVersionHistory(home).current, activated[0]);
  await assert.rejects(rolledBack.rollback({ id: activated[0], confirm: true }, ""), /已经在运行/u);
});
