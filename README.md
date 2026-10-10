# 程序中心（ProgramHub）

本项目按 Goal 串行开发程序中心。G0～G4 已完成，G5「集成回归与交付候选」正在收尾；当前为本地候选，真实恢复演练、Windows 飞书验收与线上发布尚未完成。

第一版采用飞书妙搭全栈应用，从公司飞书工作台打开；办公电脑在人工完成 SVN 更新后运行本地发布工具。妙搭托管页面、业务、数据和程序文件，不需要公司提供 Linux 或 Windows 服务器。入口、身份、发布与授权规则见 [产品与架构设计](docs/architecture.md)，实现进度见 [项目进度](ROADMAP.md)。

已创建公司飞书账号名下的妙搭全栈应用「程序中心」，应用 ID 由 `program-hub-app/.spark/meta.json` 管理。当前已实现命名解析、精确匹配、文件名搜索、程序详情、60 秒签名下载、本人和全局下载记录、配置字典，以及基于妙搭真实角色的程序中心内账号管理；本地发布工具支持工作副本或直接目录扫描、变更预览、人工确认发布与断点恢复，服务端提供发布批次接口，管理后台可查看发布批次与明细。开发库 Schema 和隔离验收数据已建立，应用仍未推送或发布到线上。

## 当前工程

| 路径 | 职责 |
| --- | --- |
| `program-hub-app/` | 飞书妙搭官方 NestJS＋React 全栈工程 |
| `packages/contracts/` | 程序、文件修订、发布批次、下载记录和发布清单的共享类型 |
| `packages/core/` | 文件名解析、精确匹配、搜索、程序修订和下载记录领域核心 |
| `publisher/` | 本地发布工具：配置校验、工作副本状态、变更预览、人工确认发布与凭据管理 |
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

该命令会临时拉取被 `.gitignore` 排除的 `.env.local`。停止开发后不应提交该文件。本地页面验证不等于 Windows 飞书工作台验收；应用发布、正式可见范围和线上部署不属于当前已完成阶段。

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
- [用户手册](docs/user-guide.md)
- [管理员手册](docs/admin-guide.md)
- [本地发布操作手册](docs/publish-operations.md)
- [部署与恢复手册](docs/deployment-runbook.md)
- [Goal 施工清单](goals/20260922-1257-program-center-v1.md)
- [项目进度](ROADMAP.md)
