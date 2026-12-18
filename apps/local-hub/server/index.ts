import { resolve } from "node:path";

import { createLocalHubServer } from "./app.js";
import { openLocalDatabase } from "./db.js";

const host = "127.0.0.1";
const parsedPort = Number(process.env.PROGRAM_HUB_PORT ?? "4310");
const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 4310;

const db = openLocalDatabase();
const staticDir = resolve(import.meta.dirname, "../client");
const server = createLocalHubServer({ db, staticDir });

const shutdown = (): void => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(`启动失败：端口 ${port} 已被占用，请先关闭旧的程序中心进程，或设置 PROGRAM_HUB_PORT 更换端口。`);
  } else {
    console.error(`启动失败：${error.message}`);
  }
  db.close();
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`ProgramHub 本地版已启动：http://${host}:${port}`);
  console.log(`本地数据库位置：${db.path}`);
});
