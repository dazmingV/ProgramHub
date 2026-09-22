# 程序中心（ProgramHub）

本项目按 Goal 串行开发程序中心。G0「冻结实施基线」、G1「工程基础与可运行验证环境」和 G2「解析、匹配、程序与文件核心」已完成；G3 的飞书身份、服务接口和网页闭环尚未启动。

第一版采用飞书妙搭全栈应用，从公司飞书工作台打开；办公电脑在人工完成 SVN 更新后运行本地发布工具。妙搭托管页面、业务、数据和程序文件，不需要公司提供 Linux 或 Windows 服务器。入口、身份、发布与授权规则见 [产品与架构设计](docs/architecture.md)，实现进度见 [项目进度](ROADMAP.md)。

已创建公司飞书账号名下的妙搭全栈应用「程序中心」，应用 ID 由 `program-hub-app/.spark/meta.json` 管理。当前已实现可独立测试的命名解析、精确匹配、文件名搜索、程序与文件修订、下载资格和下载记录领域核心；这些能力尚未接入妙搭数据库、服务接口或页面，也未推送或发布到线上。

## 当前工程

| 路径 | 职责 |
| --- | --- |
| `program-hub-app/` | 飞书妙搭官方 NestJS＋React 全栈工程 |
| `packages/contracts/` | 程序、文件修订、用户授权、发布批次、下载记录和发布清单的共享类型 |
| `packages/core/` | 文件名解析、精确匹配、搜索、程序修订和下载记录领域核心 |
| `publisher/` | Windows 本地发布工具基础；G1 只实现无密钥配置校验 |
| `.env.example` | 本地发布工具的非敏感配置示例 |
| `program-hub-app/.env.example` | 妙搭应用的非敏感日志配置示例 |

项目统一使用 Node.js 24，`.nvmrc` 可供 nvm 选择版本。首次安装使用：

```bash
nvm use
npm run bootstrap
```

`program-hub-app/` 保持为独立妙搭工程，不加入根 npm workspace。根安装入口会跳过官方工程的 Git hook 安装，避免修改 ProgramHub 根仓库配置。

统一检查入口：

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run check
```

公司飞书账号已通过 `lark-cli` 授权时，可启动妙搭本地开发环境：

```bash
npm --prefix program-hub-app run dev:local
```

该命令会临时拉取被 `.gitignore` 排除的 `.env.local`。停止开发后不应提交该文件。应用发布与线上部署不属于当前已完成阶段。

验证发布工具配置时，从 `.env.example` 取得变量并通过进程环境传入：

```bash
npm run publisher:check
```

命令只输出非敏感配置摘要。真实发布凭据必须存入操作系统凭据库，不能写入 `.env` 或仓库。

## 文档入口

- [项目规范](AGENTS.md)
- [产品与架构设计](docs/architecture.md)
- [技术设计](docs/technical-design.md)
- [程序文件命名协议](docs/naming-protocol.md)
- [验收记录](docs/acceptance-report.md)
- [Goal 施工清单](goals/20260922-1257-program-center-v1.md)
- [项目进度](ROADMAP.md)
