import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { createLocalHubServer } from "./app.js";
import { fixture } from "./fixture.test-helper.js";
import { manifestMessage, newer, parseManifest, unpackRelease, validateRelease } from "./release.js";
import { checkDestination, Updates } from "./updates.js";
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

it("orders numeric versions, rejects downgrades, tampering and unsafe update paths", (t) => {
  assert.ok(newer("1.10.0", "1.9.9"));
  assert.throws(() => validateRelease({ version: "../bad", notes: "", publicKey: "" }));
  const { zip, info, out, current, release, svn, file } = bundle(t);
  assert.throws(() => unpackRelease(zip, out, current, ""), /校验码/u);
  assert.throws(() => unpackRelease(zip, out, current, "a".repeat(64)), /校验码/u);
  assert.throws(() => unpackRelease(zip, out, release, info.sha256), /更新的/u);
  const malicious = Buffer.from(zip);
  malicious.write("../", malicious.indexOf("ProgramHub/app/client/assets/page.js") + "ProgramHub/".length);
  assert.throws(() => unpackRelease(malicious, out, current, digest(malicious)), /非法路径/u);
  assert.throws(() => checkDestination(svn, svn));
  file(".svn/entries");
  assert.throws(() => checkDestination(join(svn, "sub"), ""));
  assert.equal(existsSync(out), false);
  assert.deepEqual(unpackRelease(zip, out, current, info.sha256), release);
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
  assert.deepEqual(await (await fetch(base)).json(), { configured: false });
  writeFileSync(config, source);
  assert.equal((await fetch(base)).status, 400);
  writeFileSync(join(source, "latest.json"), JSON.stringify(info));
  writeFileSync(join(source, "ProgramHub-v1.1.0-Windows-x64.zip"), zip);
  assert.equal((await (await fetch(base)).json()).latest.version, "1.1.0");
  const apply = (headers: Record<string, string>) => fetch(base + "/apply", { method: "POST", headers });
  const confirmed = { origin, "x-confirm-update": "yes", "x-package-version": info.version };
  assert.equal((await apply({ origin })).status, 400);
  assert.equal((await apply({ ...confirmed, origin: "https://example.org" })).status, 400);
  assert.equal((await apply({ ...confirmed, "x-package-hash": "0".repeat(64) })).status, 400);
  assert.deepEqual(activated, []);
  const response = await apply({ ...confirmed, "x-package-hash": info.sha256 });
  assert.deepEqual(await response.json(), { version: info.version });
  await server.shutdown();
  assert.equal(activated.length, 1);
  assert.equal(server.listening, false);
});
