import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";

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
}

export const createLocalHubServer = (options: LocalHubServerOptions): Server => {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (req.method === "GET" && url.pathname === "/api/health") {
        sendJson(res, 200, {
          status: "ok",
          version: "0.2.0",
          nodeVersion: process.version,
          dbPath: options.db.path,
          stats: getDatabaseStats(options.db),
        });
        return;
      }

      if (url.pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: "接口不存在" });
        return;
      }

      if (req.method === "GET" && options.staticDir !== undefined) {
        if (tryServeStatic(url.pathname, options.staticDir, res)) return;
      }

      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not Found");
    } catch {
      sendJson(res, 500, { error: "本地服务内部错误" });
    }
  });
};
