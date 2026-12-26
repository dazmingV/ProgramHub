# 程序中心（ProgramHub）

面向个人使用的本地单机汇川 PLC 程序管理工具，支持 Mac 与 Windows 双平台运行。它对本地 SVN 工作副本执行**严格只读扫描**，解决真实目录中大量自由命名工程文件夹难以按配置查找、核对和干净打包发给现场的问题。

首次使用请看[使用手册](docs/user-guide.md)。先在「词典与设置」保存本机目录、导入常用词典，再执行首次扫描。

## 核心能力

- **只读扫描**：自动识别含 `.hcp` 的汇川工程文件夹（命中即停下钻，自然过滤 `BackUP/` 与 `Simulator/`）及程序 `.zip`，支持配置忽略纯资料目录，绝不改动 SVN 原始文件。
- **6 维度标签管理**：拆分 **PLC 型号、设备系列、管数、客户、功能标签（多选）、模块标签（多选）**，扫描时按路径与名称自动初筛提取，支持界面手工核对、修正与备注。
- **灵活筛选**支持组合关键词与 6 个维度的条件。客户可多选，勾选「通用」可同时查看通用程序。功能和模块需包含全部勾选项。
- **取用与追溯**：支持一键在 Finder／资源管理器中定位、一键打包干净 `.zip`（默认剔除 `BackUP`/`Simulator`/`.tmp`/`.datBAK` 等冗余文件，可选原样完整）以及可选填设备 SN 记录本地历史。
- **双机同步**：单文件本地 SQLite（可自定义路径）＋一键导出／导入 JSON 快照，方便在 Mac 与公司 Windows 办公电脑间同步标签和 SN 记录。

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `packages/core/` | 零依赖领域核心：6 维度模型、跨平台路径归一化、SN 校验、灵活筛选 |
| `apps/local-hub/` | 本地单机应用：Node.js 24 `node:sqlite` 服务端与 React＋Vite 前端 |
| `scripts/` | Mac（`start-mac.command`）与 Windows（`start-windows.bat`）双击启动脚本 |
| `docs/architecture.md` | 个人 MVP 现行产品与架构设计 |
| `docs/archive/` | 历史妙搭方案留档（完整代码保存在 `archive/miaoda-v0` 分支） |

## Windows 同事版

维护者在 Mac 上运行 `npm run package:win`，将 `dist/windows/` 中的 Windows x64 完整 ZIP 发给同事。解压后双击「启动程序中心.bat」，无需单独安装 Node.js。后续打开顶部导航的「版本更新」，查看本版改动、选择本地包、使用共享目录或回退历史版本。详见[绿色版与升级说明](docs/windows-release.md)。

## 源码版快速开始

需要 **Node.js 24**（内置 `node:sqlite`，无需额外编译环境）：

```bash
nvm use
npm install
npm run check
npm run start
```

双击 Mac 或 Windows 源码启动脚本时，脚本会检查构建产物和源码修改时间，按需重新构建并在后台启动服务。直接运行 `npm run start` 前请先用 `npm run build` 或 `npm run check` 更新构建产物。

源码模式在顶部「版本更新」展示 `CHANGELOG.md` 中的当前版本改动，并提供「选择更新包校验」和「选择回退包校验」，分别校验新版、旧版 ZIP 的版本方向、文件完整性和更新说明；校验只使用系统临时目录，不覆盖源码。正式分发时，使用者选择维护者提供的 ZIP 并确认更新，无需 GitHub 或联网检查。

启动后浏览器访问 `http://127.0.0.1:4310`。也可直接双击 `scripts/start-mac.command`（Mac）或 `scripts/start-windows.bat`（Windows）。

退出时点击顶部栏右侧的电源图标，再点「确认关闭」。仅关闭浏览器标签页时，服务会继续运行。

常用环境变量（均可选）：

- `PROGRAM_HUB_PORT`：本地监听端口，默认 `4310`。
- `PROGRAM_HUB_DB_PATH`：本地 SQLite 文件路径，默认 `~/.program-hub/data.sqlite`。

## 文档入口

- [使用手册](docs/user-guide.md)
- [项目规范](AGENTS.md)
- [产品与架构设计](docs/architecture.md)
- [项目进度](ROADMAP.md)
