import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import type { Socket } from "node:net";
import { extname, resolve, sep } from "node:path";
import { finished } from "node:stream/promises";

import type { FlexibleFilterQuery } from "@program-hub/core";
import { chooseDirectory } from "./directory-dialog.js";
import { exportProgram, revealExportRecord, revealProgram, ZipQueue } from "./exporter.js";
import { actions, Repository, type RecordQuery } from "./repository.js";
import { indexVersion, programIndex } from "./index-cache.js";
import { scanPrograms } from "./scanner.js";
import { exportSnapshot, importSnapshot } from "./snapshot.js";
import { bool, check, HubError, name, object, oneOf, serial, string } from "./validation.js";
import { verifyUploadedRelease, type Updates } from "./updates.js";
import { getDatabaseStats, type LocalHubDatabase } from "./db.js";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const sendJson = (res: ServerResponse, statusCode: number, payload: unknown): void => {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
};

const tryServeStatic = (reqPath: string, staticDir: string, res: ServerResponse): boolean => {
  const resolvedRoot = resolve(staticDir);
  if (!existsSync(resolvedRoot)) return false;

  const cleanPath = reqPath === "/" ? "/index.html" : reqPath;
  const candidate = resolve(resolvedRoot, `.${cleanPath}`);
  const isInsideRoot = candidate === resolvedRoot || candidate.startsWith(`${resolvedRoot}${sep}`);

  const filePath =
    isInsideRoot && existsSync(candidate) && statSync(candidate).isFile()
      ? candidate
      : resolve(resolvedRoot, "index.html");

  if (!existsSync(filePath) || !statSync(filePath).isFile()) return false;

  const ext = extname(filePath).toLowerCase();
  res.writeHead(200, { "content-type": CONTENT_TYPES[ext] ?? "application/octet-stream" });
  res.end(readFileSync(filePath));
  return true;
};

export interface LocalHubServerOptions {
  readonly db: LocalHubDatabase;
  readonly staticDir?: string;
  readonly chooseDirectory?: typeof chooseDirectory;
  readonly updates?: Updates;
  readonly developmentRelease?: { version: string; modifiedAt: string; notes?: string };
  readonly revealFile?: Parameters<typeof revealExportRecord>[2];
  readonly reveal?: typeof revealProgram;
}

async function readBody(req: IncomingMessage) {
  const limit = 20 * 1024 * 1024;
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) {
      req.resume();
      throw new HubError(400, "请求体超过 20 MB。");
    }
    chunks.push(chunk);
  }
  if (!length) return {};
  try {
    return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
  } catch {
    throw new HubError(400, "请求体必须是有效的 JSON 对象。");
  }
}

const sorts = ["updated_desc", "name_asc", "verified_first"] as const;
function flexibleQuery(input: URLSearchParams): FlexibleFilterQuery {
  const params = new URLSearchParams([...input].filter(([, value]) => value !== ""));
  const tags = (key: string) => params.getAll(key).flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean);
  const customerIds = [...params.getAll("customerIds"), ...params.getAll("customerId")].map(name);
  // 旧版单客户请求默认包含通用程序，新版多选只匹配勾选项。
  if (params.has("customerId") && !params.has("customerIds") && !params.has("customerScope")) {
    params.set("customerScope", "common_and_selected");
  }
  return {
    customerIds,
    ...Object.fromEntries(["keyword", "plcModelId", "machineSeriesId", "tubeCountId"]
      .filter((key) => params.has(key)).map((key) => [key, string(params.get(key))])),
    ...(params.has("customerScope") ? { customerScope: oneOf(params.get("customerScope"),
      ["all", "common_only", "common_and_selected", "selected_only"]) } : {}),
    ...(params.has("verifyStatus") ? { verifyStatus: oneOf(params.get("verifyStatus"), ["auto", "verified"]) } : {}),
    featureIds: tags("featureIds"), moduleIds: tags("moduleIds"),
    includeMissing: ["1", "true"].includes(oneOf(params.get("includeMissing") ?? "false", ["1", "0", "true", "false"])),
    sort: oneOf(params.get("sort") ?? "updated_desc", sorts),
  };
}

function recordQuery(input: URLSearchParams): RecordQuery {
  const params = new URLSearchParams([...input].filter(([, value]) => value !== ""));
  return {
    ...Object.fromEntries(["keyword", "serialNumber", "from", "to"].filter((key) => params.has(key))
      .map((key) => [key, string(params.get(key))])),
    ...Object.fromEntries(["limit", "offset"].filter((key) => params.has(key)).map((key) => {
      const raw = params.get(key) ?? "";
      check(/^\d+$/u.test(raw) && Number.isSafeInteger(Number(raw)), "分页参数必须是非负整数。");
      return [key, Number(raw)];
    })),
    ...(params.has("action") ? { action: oneOf(params.get("action"), actions) } : {}),
  };
}

function checkLocalRequest(req: IncomingMessage) {
  const host = req.headers.host ?? "";
  check(/^(127\.0\.0\.1|localhost)(:\d+)?$/iu.test(host), "仅允许本机访问。");
  check(!req.headers.origin || req.headers.origin === "http://" + host, "禁止跨来源请求。");
}

async function route(req: IncomingMessage, url: URL, options: LocalHubServerOptions, queue: ZipQueue) {
  const { db } = options;
  const repo = new Repository(db);
  const { pathname, searchParams } = url;
  if (options.updates && req.method === "POST" && pathname === "/api/updates/apply") {
    check(req.headers.origin && req.headers["x-confirm-update"] === "yes", "请从本机页面确认升级。");
    return options.updates.apply(req, repo.getSettings().svnRootPath);
  }
  if (options.updates && req.method === "POST" && pathname === "/api/updates/rollback") {
    check(req.headers.origin && req.headers["x-confirm-update"] === "yes", "请从本机页面确认回退。");
    return options.updates.rollback(await readBody(req), repo.getSettings().svnRootPath);
  }
  if (options.developmentRelease && req.method === "POST" && pathname === "/api/updates/verify") {
    check(req.headers.origin && req.headers["x-confirm-update"] === "yes", "请从本机页面确认校验。");
    return verifyUploadedRelease(req, { version: options.developmentRelease.version,
      notes: options.developmentRelease.notes ?? "", publicKey: "" }, req.headers["x-package-rollback"] === "yes");
  }
  if (req.method === "GET" && pathname === "/api/updates") {
    if (options.updates) return options.updates.status();
    if (options.developmentRelease) {
      const release = options.developmentRelease;
      return { configured: false, development: true, notes: release.notes ?? "", history: { current: "source",
        versions: [{ id: "source", version: release.version, activatedAt: release.modifiedAt }] } };
    }
  }
  const body = req.method === "GET" ? {} : await readBody(req);
  switch (req.method + " " + pathname) {
    case "GET /api/health":
      return { status: "ok", version: options.updates?.release.version ?? options.developmentRelease?.version ?? "0.2.0",
        ...(options.updates && { portable: true, signed: !!options.updates.release.publicKey,
          rollback: process.env.PROGRAM_HUB_ROLLBACK === "1" }),
        ...(options.developmentRelease && { development: true }), nodeVersion: process.version,
        dbPath: db.path, stats: getDatabaseStats(db) };
    case "GET /api/settings": return repo.getSettings();
    case "PUT /api/settings": return repo.updateSettings(body);
    case "POST /api/dialogs/directory":
      return (options.chooseDirectory ?? chooseDirectory)(oneOf(body.purpose, ["svn", "export"]));
    case "POST /api/scan": {
      const full = body.full === undefined ? false : bool(body.full);
      const version = indexVersion(db);
      const { entries, cache, ...stats } = await scanPrograms(repo.getSettings(), full ? undefined : repo.getScanCache());
      if (version !== indexVersion(db)) throw new HubError(409, "扫描期间数据已更新，请重新扫描。");
      return { ...repo.applyScanResults(entries, cache), ...stats, ignored: stats.skippedIgnoredDirs };
    }
    case "GET /api/dictionaries": return repo.listDictionaryTerms();
    case "POST /api/dictionaries": return repo.createDictionaryTerm(body);
    case "POST /api/dictionaries/seed": return repo.seedDefaultDictionaryTerms();
    case "POST /api/programs/reextract": return repo.reextractPrograms();
    case "GET /api/programs": return programIndex(db, repo).filter(flexibleQuery(searchParams));
    case "GET /api/records": return repo.listExportRecords(recordQuery(searchParams));
    case "POST /api/records":
      if (body.action !== undefined) oneOf(body.action, ["record_only"]);
      return repo.createExportRecord({ programId: name(body.programId),
        serialNumber: serial(body.serialNumber), notes: string(body.notes ?? "") });
    case "GET /api/snapshot/export": return exportSnapshot(db);
    case "POST /api/snapshot/import":
      return importSnapshot(db, body.snapshot, oneOf(body.mode, ["merge", "replace"]));
  }

  const match = /^\/api\/(dictionaries|programs|records)\/([^/]+)(?:\/(export|reveal))?$/u.exec(pathname);
  if (match?.[2]) {
    const id = decodeURIComponent(match[2]);
    const action = match[3];
    if (match[1] === "records" && action === "reveal" && req.method === "POST") {
      return revealExportRecord(repo.getSettings(), repo.getExportRecordById(id), options.revealFile);
    }
    if (match[1] === "dictionaries" && !action) {
      if (req.method === "PUT") return repo.updateDictionaryTerm(id, body);
      if (req.method === "DELETE") return repo.deleteDictionaryTerm(id);
    }
    if (match[1] === "programs") {
      if (!action && req.method === "GET") return repo.getProgramById(id);
      if (!action && req.method === "PUT") return repo.updateProgramConfig(id, body);
      if (action && req.method === "POST") {
        const program = repo.getProgramById(id);
        const settings = repo.getSettings();
        const details = { serialNumber: serial(body.serialNumber), notes: string(body.notes ?? "") };
        if (action === "export") {
          return exportProgram(settings, program, { repository: repo, queue, ...details,
            cleanMode: body.cleanMode === undefined ? settings.defaultCleanExport : bool(body.cleanMode) });
        }
        const record = body.record === undefined ? false : bool(body.record);
        const result = await (options.reveal ?? revealProgram)(settings, program);
        if (!record) return result;
        return { ...result, record: repo.createExportRecord({ programId: id, action: "reveal", ...details }) };
      }
    }
  }
  throw new HubError(404, "接口不存在。");
}

export const createLocalHubServer = (options: LocalHubServerOptions): Server & { shutdown(): Promise<void> } => {
  const queue = new ZipQueue();
  const pending = new Set<Promise<unknown>>();
  const sockets = new Set<Socket>();
  let stopping: Promise<void> | undefined;
  let scanning = false;

  async function drain(response?: ServerResponse) {
    // 浏览器断开后，已开始的扫描、定位和打包仍需完成落库。
    await Promise.allSettled(pending);
    if (response && !response.destroyed) {
      response.setHeader("Connection", "close");
      sendJson(response, 200, { stopped: true });
      // Node 24 的 close 也会清理空闲连接，先发完确认响应。客户端提前断开时仍要关服。
      await finished(response, { cleanup: true }).catch(() => {});
    }
    if (!server.listening) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections();
      // Node 24 的空闲连接清理不覆盖浏览器尚未发送首个请求的预连接。
      for (const socket of sockets) {
        if (socket.bytesRead === 0) socket.destroy();
      }
    });
  }

  function shutdown(response?: ServerResponse) {
    return stopping ??= drain(response);
  }

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname.startsWith("/api/")) {
        checkLocalRequest(req);
        if (stopping) {
          req.resume();
          res.setHeader("Connection", "close");
          throw new HubError(409, "本地服务正在关闭。");
        }
        if (req.method === "POST" && url.pathname === "/api/shutdown") {
          check(req.headers.origin && /^application\/json(?:;|$)/iu.test(req.headers["content-type"] ?? ""),
            "请从本机程序中心页面关闭服务。");
          check((await readBody(req)).confirm === true, "请确认关闭本地服务。");
          if (stopping) throw new HubError(409, "本地服务正在关闭。");
          await shutdown(res);
          return;
        }
        const isScan = req.method === "POST" && url.pathname === "/api/scan";
        if (isScan && scanning) {
          req.resume();
          throw new HubError(409, "正在扫描中，请稍候。");
        }
        if (isScan) scanning = true;
        const task = route(req, url, options, queue);
        pending.add(task);
        try {
          sendJson(res, 200, await task);
          if (req.method === "POST" && ["/api/updates/apply", "/api/updates/rollback"].includes(url.pathname)) void shutdown();
        }
        finally {
          pending.delete(task);
          if (isScan) scanning = false;
        }
        return;
      }
      if (req.method === "GET" && options.staticDir && tryServeStatic(url.pathname, options.staticDir, res)) return;
      sendJson(res, 404, { error: "页面不存在。" });
    } catch (error) {
      if (error instanceof HubError) sendJson(res, error.status, { error: error.message });
      else if (error instanceof URIError) sendJson(res, 400, { error: "路径编码不合法。" });
      else sendJson(res, 500, { error: "本地服务内部错误。" });
    }
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  if (options.staticDir) server.once("listening", () => queue.start());
  server.once("close", () => queue.close());
  return Object.assign(server, { shutdown: () => shutdown() });
};
