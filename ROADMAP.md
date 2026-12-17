# 项目进度

## 当前状态

2026-12-17 完成全仓库深度审查与架构重梳，正式决策：**首版聚焦老板个人使用的本地单机 MVP（Node.js 24 原生 `node:sqlite`＋React，支持 Mac 与公司 Windows 双平台），彻底脱离飞书与妙搭托管**。旧妙搭工程（G0～G5）已完整归档至 Git 分支 `archive/miaoda-v0` 与 `docs/archive/miaoda-v0/`。

**阶段 1（仓库归档与骨架搭建）已完成并通过验证**；下一步进入阶段 2（只读扫描、关键词初筛、干净打包与快照导入导出）。架构真源见 [产品与架构设计](docs/architecture.md)。

## 待办

- 阶段 2：实现 SVN 根目录严格只读扫描器（`.hcp` 命中即停下钻＋`.zip` 识别＋忽略目录配置），并用真实目录 `其他（资料+汇川程序）` 做只读验收。
- 阶段 2：实现基于 6 维度词典的关键词自动初筛提取器、程序标签核对／保存接口、系统定位（Mac `open -R`／Windows `explorer /select,`）、流式干净 ZIP 打包（默认剔除 `BackUP`/`Simulator`/`.tmp`/`.datBAK`）与 SN 取用记录接口。
- 阶段 2：实现一键 JSON 快照导出与导入（合并／覆盖策略）及自定义 SQLite 路径切换。
- 阶段 3：完成 3 个清爽本地页面（程序库双模式筛选与核对抽屉、词典与扫描设置、SN 取用记录）并做浏览器视觉自检。
- 阶段 3：在 Mac 与公司 Windows 办公电脑实测双击启动脚本、中文路径定位、干净 ZIP 打包及双机 JSON 快照同步。

## 最近完成

- 2026-12-17 18:00：完成阶段 1 仓库归档与新骨架搭建：创建归档分支 `archive/miaoda-v0`（`2891fc4`），旧文档移入 `docs/archive/miaoda-v0/`，清理旧妙搭目录，重建 `packages/core/` 6 维度核心与 `apps/local-hub/` 本地单机应用骨架（`node:sqlite` 5 表 Schema＋`/api/health`＋React 壳＋Mac/Windows 启动脚本），同步更新 `AGENTS.md`、`README.md`、`docs/architecture.md`。
- 2026-12-17 17:45：完成 `/grill-me` 全量架构重梳与真实目录只读探查（发现 169 个 `.hcp` 汇川工程目录＋6 个程序 `.zip`），确定转为个人本地单机 MVP、6 维度配置、双模式查询、干净 ZIP 打包与 SQLite＋JSON 双机同步方案。
- 2026-12-17 16:50：完成旧版全仓库只读代码与安全审查，识别出 Windows 凭据脚本必败、妙搭云端依赖断裂、发布半提交与恢复死锁等 14 项高危问题，触发架构重新评估。
- 2026-10-10 09:27：旧版妙搭方案完成 G5 本地集成候选验证（已归档至 `archive/miaoda-v0`）。

## 最近验证

- 2026-12-17 18:04：Node.js `v24.15.0` 下执行 `npm install` 与 `npm run check` 全部通过（退出码 0；TypeScript 类型检查、ESLint、12 项单元测试、服务端编译与 Vite 前端构建 1.55 秒完成）；真实启动生产产物 `apps/local-hub/dist/server/index.js` 验证 `node:sqlite` 落盘建库（WAL 模式）及 `GET /api/health`、`GET /` 返回 HTTP 200，未执行 Windows 实机启动脚本测试。
- 2026-12-17 17:15：只读探查真实 SVN 目录 `其他（资料+汇川程序）`，确认包含 169 个 `.hcp` 汇川工程目录（命中停下钻可自然过滤 44 个 `BackUP/` 与 `Simulator/` 子目录）、6 个程序 `.zip`、1 个 `.export` 及 2 个纯资料目录，未改动任何文件。
