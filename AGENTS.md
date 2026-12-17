# ProgramHub 项目规范

## 项目定位与入口

ProgramHub（程序中心）是面向个人使用的跨平台本地单机工具，用于对内网 SVN 汇川 PLC 程序目录做**严格只读扫描**、6 维度配置标签管理、双模式查询匹配、一键定位与干净打包导出，并记录可选设备 SN 取用历史。

开始工作先阅读本文件和 `ROADMAP.md`；产品与架构设计以 `docs/architecture.md` 为现行真源，项目用法见 `README.md`。旧版飞书妙搭全栈探索已归档至 Git 分支 `archive/miaoda-v0` 与 `docs/archive/miaoda-v0/`，不作为现行真源。

## 核心顶层目录职责

- `packages/core/`：零外部运行依赖的纯领域核心（6 维度类型、POSIX/NFC 路径归一化、SN 校验、灵活筛选、严格精确匹配，以及后续的关键词初筛提取规则）。
- `apps/local-hub/`：本地单机全栈应用。`server/` 使用 Node.js 24 原生 `node:sqlite` 与轻量 `node:http`；`client/` 使用 React＋Vite 提供本地浏览器界面。
- `scripts/`：Mac（`start-mac.command`）与 Windows（`start-windows.bat`）一键启动脚本。
- `docs/`：现行正式文档（`docs/architecture.md`）；`docs/archive/` 仅存历史留档，默认不作为现行真源读取。

## 硬性约定与执行红线

- **SVN 目录绝对只读**：扫描、提取、定位与打包导出均不得修改 SVN 工作副本中的任何文件名、目录结构或文件内容，不得向 SVN 目录写入隐藏文件，也不自动执行 `svn update`。
- **程序识别边界**：目录内含 `.hcp` 文件时即识别为单个汇川工程并停止向下递归（自然过滤 `BackUP/`、`Simulator/`）；其余路径下的 `.zip` 识别为压缩包程序；自动跳过 `.svn/` 与系统杂项，并支持用户配置忽略目录（如纯设备资料目录）。
- **跨平台唯一键**：程序统一按「相对 SVN 根目录的 POSIX `/` 路径＋Unicode NFC」绑定，所有排序使用确定性码点比较，禁止在哈希或稳定排序中使用无显式 locale 的 `localeCompare`。
- **仅监听本机回环**：本地 HTTP 服务默认绑定 `127.0.0.1`，不向局域网裸露文件系统接口；所有本地文件访问必须校验路径归属在用户配置的 SVN 根目录或导出目录内。
- **不提交本地数据与敏感文件**：本地 SQLite 数据文件、导出包、真实客户程序与 `.tmp/` 临时产物不得提交到 Git。

## 常用命令与验证

- 统一使用 Node.js 24（见 `.nvmrc`），原生内置 `node:sqlite`，避免引入需要 Windows C++ 编译的原生依赖。
- 安装依赖：`npm install`
- 全量校验：`npm run check`（依次执行 `typecheck`、`lint`、`test`、`build`）
- 启动生产模式本地服务：`npm run start`（默认 `http://127.0.0.1:4310`，可用 `PROGRAM_HUB_PORT` / `PROGRAM_HUB_DB_PATH` 覆盖）
- 双平台启动脚本：Mac 运行 `scripts/start-mac.command`，Windows 运行 `scripts/start-windows.bat`
