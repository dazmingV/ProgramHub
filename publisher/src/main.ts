#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

import { CAPACITY_POLICY, type DictionaryTermRecord, type PublishManifestV1 } from "@program-hub/contracts";
import { parseProgramFileName } from "@program-hub/core";

import { PublishApiClient } from "./client.js";
import { loadPublisherConfig, resolveScanRoot, type PublisherConfig } from "./config.js";
import { resolveCredentialProvider, type CredentialProvider } from "./credentials.js";
import { classifyFiles, type ClassifiedFile } from "./classify.js";
import { planChanges, type PublishPlan } from "./diff.js";
import { isPublisherError, PublisherError } from "./errors.js";
import { buildManifest, manifestHashOf } from "./manifest.js";
import { scanWorkingCopy, type ScannedFile } from "./scanner.js";
import { PublisherStateStore } from "./state.js";
import { assertWorkingCopyClean, CliSvnPort, isSvnCommandAvailable, type SvnPort } from "./svn.js";

const usage = `ProgramHub 本地发布工具

用法：
  program-hub-publisher --check-config                 校验非密钥配置
  program-hub-publisher status [--json]                查看工作副本与服务端发布状态
  program-hub-publisher preview [--json]               扫描并预览变更（dry-run，不产生任何外部写入）
  program-hub-publisher publish [选项]                 人工确认后发布

publish 选项：
  --yes                        跳过交互确认（仍需处理重命名候选）
  --rename <旧路径=新路径>     确认重命名候选，可重复传入
  --treat-rename-as-new        放弃重命名识别，按新增+删除处理（产生新程序）
  --json                       以 JSON 输出结果

环境变量（除凭据外）见 .env.example；发布凭据从操作系统凭据存储或
PROGRAM_HUB_PUBLISH_TOKEN 读取，工具不会修改工作副本，也不会执行 svn update。
未安装 svn 命令时自动进入直接目录模式：跳过工作副本校验，修订号从
PROGRAM_HUB_SVN_REVISION 读取（SVN 客户端显示的版本号）。`;

interface CliOptions {
  command: string | undefined;
  json: boolean;
  yes: boolean;
  renames: Array<{ from: string; to: string }>;
  treatRenameAsNew: boolean;
}

const parseArgs = (argv: readonly string[]): CliOptions => {
  const options: CliOptions = {
    command: argv[2],
    json: false,
    yes: false,
    renames: [],
    treatRenameAsNew: false,
  };
  for (const arg of argv.slice(3)) {
    if (arg === "--json") options.json = true;
    else if (arg === "--yes") options.yes = true;
    else if (arg === "--treat-rename-as-new") options.treatRenameAsNew = true;
    else if (arg.startsWith("--rename=")) {
      const pair = arg.slice("--rename=".length);
      const index = pair.indexOf("=");
      if (index <= 0 || index === pair.length - 1) {
        throw new PublisherError("invalid_args", `--rename 需要形如 --rename=旧路径=新路径，收到：${arg}`);
      }
      options.renames.push({ from: pair.slice(0, index), to: pair.slice(index + 1) });
    } else {
      throw new PublisherError("invalid_args", `未知参数：${arg}`);
    }
  }
  return options;
};

interface PreparedPlan {
  config: PublisherConfig;
  workingCopy: { revision: string; checked: boolean };
  scanRoot: string;
  files: ScannedFile[];
  skippedNonZip: number;
  previous: PublishManifestV1 | null;
  classified: ClassifiedFile[];
  plan: PublishPlan;
  manifest: PublishManifestV1;
  manifestHash: string;
}

/**
 * 解析工作副本上下文。检测到 svn 命令行时执行只读校验（svn info/status）；
 * 未检测到时降级为直接目录模式：跳过工作副本校验，修订号必须来自
 * PROGRAM_HUB_SVN_REVISION（发布人从 SVN 客户端读取）。
 */
const resolveWorkingCopy = async (config: PublisherConfig, svn: SvnPort): Promise<PreparedPlan["workingCopy"]> => {
  if (await isSvnCommandAvailable()) {
    const [svnInfo, statusEntries] = await Promise.all([
      svn.info(config.svnWorkingCopy),
      svn.status(config.svnWorkingCopy),
    ]);
    assertWorkingCopyClean(statusEntries);
    return { revision: svnInfo.revision, checked: true };
  }
  if (config.svnRevisionOverride === undefined) {
    throw new PublisherError(
      "svn_revision_required",
      "未检测到 svn 命令，无法自动读取工作副本修订号；请把 SVN 客户端显示的修订号写入 PROGRAM_HUB_SVN_REVISION 后重试。",
    );
  }
  return { revision: config.svnRevisionOverride, checked: false };
};

const preparePlan = async (
  config: PublisherConfig,
  svn: SvnPort,
  client: PublishApiClient,
): Promise<PreparedPlan> => {
  const [workingCopy, dictionary, lastManifest] = await Promise.all([
    resolveWorkingCopy(config, svn),
    client.getDictionary(),
    client.getLastManifest(config.repositoryId),
  ]);

  const scanRoot = resolveScanRoot(config);
  const scan = await scanWorkingCopy(scanRoot);
  const files = scan.files;
  const previous = lastManifest?.manifest ?? null;
  const historicalBaseline = previous === null;
  const terms: readonly DictionaryTermRecord[] = dictionary;
  const parseFileName = (fileName: string, baseline: boolean) =>
    parseProgramFileName({ fileName, dictionary: terms, historicalBaseline: baseline });
  const classified = classifyFiles(files, parseFileName, historicalBaseline);
  const plan = planChanges(previous, classified);
  const manifest = buildManifest({
    repositoryId: config.repositoryId,
    repositoryRelativePath: config.scanSubdir,
    svnRevision: workingCopy.revision,
    previousManifestHash: lastManifest?.batch.manifestHash ?? null,
    files: classified.map((file) => ({ ...file.scan, parseStatus: file.parse.status })),
  });
  return {
    config,
    workingCopy,
    scanRoot,
    files,
    skippedNonZip: scan.skippedNonZip,
    previous,
    classified,
    plan,
    manifest,
    manifestHash: manifestHashOf(manifest),
  };
};

const formatPlan = (prepared: PreparedPlan): string => {
  const { plan } = prepared;
  const lines: string[] = [
    `仓库：${prepared.config.repositoryId}（${prepared.config.scanSubdir || "."}）`,
    `SVN 修订：r${prepared.workingCopy.revision}${prepared.workingCopy.checked ? "" : "（直接目录模式，未做工作副本校验）"}`,
    `清单哈希：${prepared.manifestHash}`,
    `基线：${prepared.previous === null ? "首次发布（历史基线）" : `r${prepared.previous.svnRevision} 之后`}`,
    "",
    `新增 ${plan.adds.length}、内容修改 ${plan.replaces.length}、删除 ${plan.removes.length}、未变化 ${plan.unchanged.length}、命名异常 ${plan.anomalies.length}`,
  ];
  if (prepared.skippedNonZip > 0) {
    lines.push(`（已跳过 ${prepared.skippedNonZip} 个非 ZIP 文件，第一版只发布 ZIP）`);
  }
  if (!prepared.workingCopy.checked) {
    lines.push(
      "",
      "⚠️ 直接目录模式：未检测到 svn 命令，已跳过工作副本校验（冲突、本地修改、未版本化文件不会自动发现）。",
      "请确认该目录已用 SVN 客户端更新到 r" + prepared.workingCopy.revision + " 且没有本地改动。",
    );
  }
  if (plan.renameCandidates.length > 0) {
    lines.push("", "重命名候选（需人工确认，不会自动合并）：");
    for (const candidate of plan.renameCandidates) {
      lines.push(`  - ${candidate.from} -> ${candidate.to}`);
    }
  }
  if (plan.ambiguousRenames.length > 0) {
    lines.push("", "重命名歧义（禁止自动处理，请人工核实后调整目录再发布）：");
    for (const candidate of plan.ambiguousRenames) {
      lines.push(`  - ${candidate.from} -> ${candidate.to}`);
    }
  }
  if (plan.anomalies.length > 0) {
    lines.push("", "命名异常（只记录、不进入结构化匹配）：");
    for (const file of plan.anomalies) {
      const first = file.parse.errors[0];
      lines.push(`  - ${file.scan.path}（${first?.code ?? "naming_error"}）`);
    }
  }
  if (plan.removes.length > 0) {
    lines.push("", "删除（将使对应程序失效，历史修订与下载记录保留）：");
    for (const removed of plan.removes) lines.push(`  - ${removed.path}`);
  }
  return lines.join("\n");
};

const confirmText = async (question: string): Promise<boolean> => {
  const rl = createInterface({ input, output });
  try {
    const answer = await rl.question(`${question}（输入 yes 继续）：`);
    return answer.trim().toLowerCase() === "yes";
  } finally {
    rl.close();
  }
};

const validateRenames = (
  confirmed: ReadonlyArray<{ from: string; to: string }>,
  candidates: PublishPlan["renameCandidates"],
): void => {
  const candidateKeys = new Set(candidates.map((candidate) => `${candidate.from}\u0000${candidate.to}`));
  for (const rename of confirmed) {
    if (!candidateKeys.has(`${rename.from}\u0000${rename.to}`)) {
      throw new PublisherError(
        "rename_not_candidate",
        `${rename.from} -> ${rename.to} 不是可核实的重命名候选，拒绝确认。`,
      );
    }
  }
};

const runStatus = async (
  config: PublisherConfig,
  svn: SvnPort,
  client: PublishApiClient,
  json: boolean,
): Promise<void> => {
  const workingCopy = await resolveWorkingCopy(config, svn).catch((error: unknown) => {
    // status 允许在未配置修订号时降级展示：目录模式只需要修订号可缺省。
    if (isPublisherError(error) && error.code === "svn_revision_required") {
      return { revision: "?", checked: false };
    }
    throw error;
  });
  const [state, lastManifest] = await Promise.all([
    new PublisherStateStore().get(config.repositoryId),
    client.getLastManifest(config.repositoryId),
  ]);
  const payload = {
    workingCopy: {
      revision: workingCopy.revision,
      checked: workingCopy.checked,
      clean: workingCopy.checked,
    },
    localState: state,
    serverLastCommitted: lastManifest?.batch ?? null,
  };
  if (json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  if (workingCopy.checked) {
    console.log(`工作副本：r${payload.workingCopy.revision}，干净`);
  } else {
    console.log(`工作副本：直接目录模式（未检测 svn 命令），修订号 ${workingCopy.revision === "?" ? "未配置" : `r${workingCopy.revision}`}，未做工作副本校验`);
  }
  if (state === null) {
    console.log("本地状态：无（可从服务端最近成功清单恢复）");
  } else {
    console.log(`本地状态：批次 ${state.lastCommittedBatchId}，清单 ${state.lastManifestHash}，r${state.lastSvnRevision ?? "?"}，${state.committedAt ?? "?"}`);
  }
  console.log(
    lastManifest === null
      ? "服务端：尚无已提交发布"
      : `服务端：批次 ${lastManifest.batch.id}，清单 ${lastManifest.batch.manifestHash}，r${lastManifest.batch.svnRevision}`,
  );
};

const runPreview = async (prepared: PreparedPlan, json: boolean): Promise<void> => {
  if (json) {
    console.log(
      JSON.stringify(
        {
          svnRevision: prepared.workingCopy.revision,
          manifestHash: prepared.manifestHash,
          isHistoricalBaseline: prepared.previous === null,
          fileCount: prepared.files.length,
          skippedNonZip: prepared.skippedNonZip,
          plan: prepared.plan,
          manifest: prepared.manifest,
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log(formatPlan(prepared));
};

const runPublish = async (
  prepared: PreparedPlan,
  client: PublishApiClient,
  options: CliOptions,
): Promise<number> => {
  const { plan } = prepared;
  if (plan.ambiguousRenames.length > 0) {
    console.error("存在重命名歧义，发布已停止。请人工核实目录后重新发布：");
    for (const candidate of plan.ambiguousRenames) {
      console.error(`  - ${candidate.from} -> ${candidate.to}`);
    }
    return 1;
  }

  const confirmedRenames = options.treatRenameAsNew ? [] : options.renames;
  if (!options.treatRenameAsNew) validateRenames(confirmedRenames, plan.renameCandidates);

  const pendingRenames = plan.renameCandidates.filter(
    (candidate) =>
      !confirmedRenames.some((rename) => rename.from === candidate.from && rename.to === candidate.to),
  );
  if (pendingRenames.length > 0 && !options.treatRenameAsNew && !options.yes) {
    console.log("以下重命名候选尚未确认：");
    for (const candidate of pendingRenames) {
      console.log(`  - ${candidate.from} -> ${candidate.to}`);
    }
    const accepted = await confirmText("确认以上重命名并保持程序 ID 不变？");
    if (!accepted) {
      console.error("发布已取消。可用 --rename=旧=新 精确确认，或 --treat-rename-as-new 放弃重命名识别。");
      return 1;
    }
    confirmedRenames.push(...pendingRenames.map((candidate) => ({ from: candidate.from, to: candidate.to })));
  }

  // 零变更（含重命名候选）时不创建空批次：清单基线未变化，发布只会制造噪声记录。
  const hasChanges =
    plan.adds.length > 0 ||
    plan.replaces.length > 0 ||
    plan.removes.length > 0 ||
    plan.renameCandidates.length > 0 ||
    plan.anomalies.length > 0;
  if (!hasChanges) {
    console.log("没有变更，无需发布（清单基线未变化）。");
    return 0;
  }

  const oversized = prepared.files.filter(
    (file) => file.sizeBytes > CAPACITY_POLICY.baselineLargestFileBytes,
  );
  if (oversized.length > 0) {
    console.error(`以下文件超过 ${CAPACITY_POLICY.baselineLargestFileBytes / 1_000_000} MB 单文件基线，发布已停止：`);
    for (const file of oversized) console.error(`  - ${file.path}`);
    return 1;
  }

  if (!options.yes) {
    console.log(formatPlan(prepared));
    const accepted = await confirmText("确认按以上清单发布？");
    if (!accepted) {
      console.log("发布已取消。");
      return 1;
    }
  }

  const batch = await client.createBatch(prepared.manifest, confirmedRenames);
  if (batch.status === "committed") {
    console.log(`批次 ${batch.id} 已提交过（清单哈希幂等），无需重复发布。`);
    await new PublisherStateStore().saveCommitted({
      repositoryId: prepared.config.repositoryId,
      batchId: batch.id,
      manifestHash: prepared.manifestHash,
      svnRevision: prepared.workingCopy.revision,
      committedAt: new Date().toISOString(),
    });
    return 0;
  }
  if (batch.status === "failed") {
    console.error(`批次 ${batch.id} 处于失败状态：${batch.errorCode ?? ""} ${batch.errorMessage ?? ""}`);
    return 1;
  }

  for (const required of batch.uploadRequired) {
    const bytes = await readFile(`${prepared.scanRoot}/${required.path}`);
    await client.uploadFile(batch.id, required.sha256, new Uint8Array(bytes).buffer);
    console.log(`已上传 ${required.path}`);
  }

  const result = await client.commitBatch(batch.id);
  if (result.status !== "committed") {
    console.error(`批次 ${result.id} 提交失败：${result.errorCode ?? ""} ${result.errorMessage ?? ""}`);
    console.error("上一次成功批次仍在线上服务；可修复问题后重新执行 publish 恢复。");
    return 1;
  }

  await new PublisherStateStore().saveCommitted({
    repositoryId: prepared.config.repositoryId,
    batchId: result.id,
    manifestHash: prepared.manifestHash,
    svnRevision: prepared.workingCopy.revision,
    committedAt: new Date().toISOString(),
  });
  console.log(
    `发布完成：批次 ${result.id}，新增 ${result.changeSummary.add}、修改 ${result.changeSummary.replace}、重命名 ${result.changeSummary.rename}、删除 ${result.changeSummary.remove}、异常 ${result.changeSummary.error}。`,
  );
  return 0;
};

const main = async (): Promise<number> => {
  const options = parseArgs(process.argv);
  if (options.command === undefined || options.command === "--help" || options.command === "-h") {
    console.log(usage);
    return options.command === undefined ? 2 : 0;
  }
  if (options.command === "--check-config") {
    const config = loadPublisherConfig(process.env);
    console.log(
      JSON.stringify({
        ok: true,
        baseUrl: config.baseUrl.origin,
        repositoryId: config.repositoryId,
        svnWorkingCopy: config.svnWorkingCopy,
        scanSubdir: config.scanSubdir,
        credentialReference: `${config.credentialService}/${config.credentialAccount}`,
      }),
    );
    return 0;
  }

  const config = loadPublisherConfig(process.env);
  const svn: SvnPort = new CliSvnPort();
  const credentials: CredentialProvider = resolveCredentialProvider(process.platform);
  const token = await credentials.resolveToken(config.credentialService, config.credentialAccount);
  const client = new PublishApiClient(config.baseUrl, config.credentialAccount, token);

  switch (options.command) {
    case "status":
      await runStatus(config, svn, client, options.json);
      return 0;
    case "preview":
      await runPreview(await preparePlan(config, svn, client), options.json);
      return 0;
    case "publish": {
      const prepared = await preparePlan(config, svn, client);
      return runPublish(prepared, client, options);
    }
    default:
      console.error(usage);
      return 2;
  }
};

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    if (isPublisherError(error)) {
      console.error(`${error.code}: ${error.message}`);
    } else {
      console.error(error instanceof Error ? error.stack ?? error.message : "未知错误");
    }
    process.exitCode = 1;
  });
