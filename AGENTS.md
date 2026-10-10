# ProgramHub 项目规范

## 项目定位与入口

程序中心是飞书工作台内的妙搭全栈应用，用于程序查询、配置匹配与下载；程序来源为内网 SVN，由办公电脑在人工更新工作副本后手动发布。开始工作先阅读本文件和 `ROADMAP.md`；产品设计以 `docs/architecture.md` 为入口，项目概览见 `README.md`。

## 目录约定

- 根目录维护项目规范、概览、进度以及统一验证入口。
- `docs/` 保存产品与架构文档；`docs/architecture.md` 是产品设计的内容源，`docs/deployment-runbook.md` 记录上线门禁与恢复步骤，其他文档按职责引用。
- `goals/` 保存按依赖顺序执行的施工清单和检查点证据索引。当前清单见 `goals/20260922-1257-program-center-v1.md`。
- `program-hub-app/` 是飞书妙搭官方 NestJS＋React 全栈工程。它保持独立依赖树，不加入根 npm workspace；后续部署必须按妙搭 `sprint/default` 分支和发布流程处理。
- `packages/contracts/` 保存跨妙搭应用与本地发布工具共享的数据边界和协议类型，不放业务流程实现。
- `packages/core/` 保存不依赖数据库和 HTTP 的解析、匹配、搜索、程序修订及下载记录领域逻辑；妙搭服务端和发布工具复用该包，不复制规则。
- `publisher/` 保存 Windows 本地发布工具，包括工作副本或直接目录扫描、预览、人工确认发布与失败重试。

## 执行边界

- G0～G4 已完成，G5 正在做本地集成回归与交付候选；真实 Windows 飞书、整库和文件对象恢复、线上发布及生产部署尚未验收。开发库包含 G3～G5 隔离验收程序和下载记录，不得当作正式发布数据。
- 架构文档区分已确认规则、设计建议和待明确事项；不得把建议、官方空白骨架或历史讨论当作已验收功能。
- SVN 是程序发布来源；发布工具不自动执行 `svn update`，只发布用户已经更新并确认的工作副本。客户展示筛选与访问权限分开，SN 不参与核心匹配。
- 命名协议以 `docs/naming-protocol.md` 为准，技术边界以 `docs/technical-design.md` 为准；两者不得复制或改写 `docs/architecture.md` 的产品规则。
- 不把 `.env.local`、飞书凭据、数据库连接、真实程序文件或用户数据提交到仓库。G1 创建的妙搭应用仍是开发资产，未发布上线。
- 官方工程安装统一从根目录执行 `npm run bootstrap`。不要直接在 `program-hub-app/` 执行会安装 Git hook 的依赖脚本，以免修改根仓库配置。

## 工程与验证

- 统一使用 Node.js 24；通过 `.nvmrc` 选择版本。
- `npm run bootstrap` 可复现安装根工作区与妙搭工程依赖。
- `npm run check` 依次执行根工作区和妙搭工程的类型检查、ESLint／Stylelint、65 个单元测试及构建。
- 发布工具配置用 `npm run publisher:check` 验证；缺少必需变量必须失败。
- 本地妙搭运行验证使用 `npm --prefix program-hub-app run dev:local`；该命令需要已授权的公司飞书账号，并会生成被忽略的 `.env.local`。

阶段自测和真实验收证据统一登记在 `docs/acceptance-report.md`；没有真实环境证据时必须标记未验证。飞书接入的最终验收须覆盖真实公司身份、程序中心授权，以及 Windows 版飞书内打开和下载的完整流程，不能以普通浏览器测试代替。本地发布验收须覆盖工作副本冲突、完整清单、上传失败、重复提交和删除传播，不能以静态配置检查代替。
