import {
  COMMON_CUSTOMER_ID, type ExportRecord, type ProgramConfig, type ProgramRecord, type SnapshotV1,
} from "@program-hub/core";
import { getDatabaseStats, type LocalHubDatabase } from "./db.js";
import {
  actions, parseConfig, parseCustomerFolderRules, parseTerm, Repository, validateDimensions,
} from "./repository.js";
import {
  bool, check, HubError, integer, name, object, oneOf, relativeKey, serial, string, strings, timestamp,
} from "./validation.js";

export function exportSnapshot(db: LocalHubDatabase): SnapshotV1 {
  const repo = new Repository(db);
  const { ignoredDirs, defaultCleanExport, cleanExcludePatterns, customerFolderRules } = repo.getSettings();
  return {
    version: 1, exportedAt: new Date().toISOString(),
    settings: { ignoredDirs, defaultCleanExport, cleanExcludePatterns, customerFolderRules },
    dictionaryTerms: repo.listDictionaryTerms(), programs: repo.listPrograms(),
    exportRecords: repo.listExportRecords(),
  };
}

function parseProgram(value: unknown): ProgramRecord {
  const p = object(value);
  const fileCount = integer(p.fileCount);
  const sizeBytes = integer(p.sizeBytes);
  check(fileCount >= 0 && sizeBytes >= 0, "文件统计不能为负数。");
  return {
    id: name(p.id), relativePath: relativeKey(p.relativePath), displayName: name(p.displayName),
    kind: oneOf(p.kind, ["hcp_dir", "zip_file"]), availability: oneOf(p.availability, ["available", "missing"]),
    verifyStatus: oneOf(p.verifyStatus, ["auto", "verified"]), config: parseConfig(p.config),
    notes: string(p.notes), fileCount, sizeBytes, sourceUpdatedAt: timestamp(p.sourceUpdatedAt),
    lastScannedAt: timestamp(p.lastScannedAt), createdAt: timestamp(p.createdAt), updatedAt: timestamp(p.updatedAt),
  };
}

function parseRecord(value: unknown): ExportRecord {
  const r = object(value);
  check(r.serialNumber !== undefined, "记录缺少 SN 字段。");
  return {
    id: name(r.id), programId: r.programId === null ? null : name(r.programId),
    relativePathSnapshot: relativeKey(r.relativePathSnapshot), displayNameSnapshot: name(r.displayNameSnapshot),
    configSnapshot: parseConfig(r.configSnapshot), action: oneOf(r.action, actions),
    exportPath: r.exportPath === null ? null : string(r.exportPath), cleanMode: bool(r.cleanMode),
    serialNumber: serial(r.serialNumber), notes: string(r.notes), createdAt: timestamp(r.createdAt),
  };
}

function parseRows<T extends { id: string }>(input: unknown, parse: (v: unknown) => T): T[] {
  check(Array.isArray(input), "快照缺少数据列表。");
  const rows = input.map(parse);
  check(new Set(rows.map((r) => r.id)).size === rows.length, "快照存在重复 ID。");
  return rows;
}

function parseSnapshot(input: unknown) {
  const s = object(input);
  check(s.version === 1, "仅支持版本 1 的快照。");
  timestamp(s.exportedAt);
  const settings = object(s.settings);
  const dictionaryTerms = parseRows(s.dictionaryTerms, parseTerm);
  const programs = parseRows(s.programs, parseProgram);
  const exportRecords = parseRows(s.exportRecords, parseRecord);
  check(!dictionaryTerms.some((term) => term.kind === "customer" &&
    term.canonicalName === "通用" && term.id !== COMMON_CUSTOMER_ID), "通用客户必须使用固定 ID。");
  const kinds = new Map(dictionaryTerms.map((term) => [term.id, term.kind]));
  kinds.set(COMMON_CUSTOMER_ID, "customer");
  for (const p of programs) validateDimensions(p.config, (id) => kinds.get(id));
  const termKeys = new Set(dictionaryTerms.map((t) => t.kind + "/" + t.canonicalName));
  check(termKeys.size === dictionaryTerms.length, "快照词项重名。");
  check(new Set(programs.map((p) => p.relativePath)).size === programs.length, "快照程序路径重复。");
  return {
    settings: {
      ignoredDirs: strings(settings.ignoredDirs).map(relativeKey),
      defaultCleanExport: bool(settings.defaultCleanExport),
      cleanExcludePatterns: strings(settings.cleanExcludePatterns),
      // 旧版快照没有该字段，缺省为空规则列表。
      customerFolderRules: settings.customerFolderRules === undefined
        ? [] : parseCustomerFolderRules(settings.customerFolderRules),
    },
    dictionaryTerms, programs, exportRecords,
  };
}

export function importSnapshot(db: LocalHubDatabase, input: unknown, mode: "merge" | "replace") {
  oneOf(mode, ["merge", "replace"]);
  const snapshot = parseSnapshot(input);
  const repo = new Repository(db);
  return repo.transaction(() => {
    if (mode === "replace") {
      db.sqlite.exec("DELETE FROM export_records; DELETE FROM programs;");
      db.sqlite.prepare("DELETE FROM dictionary_terms WHERE id <> ?").run(COMMON_CUSTOMER_ID);
    }
    db.sqlite.exec("DELETE FROM settings WHERE key='scanCache'");
    const terms = repo.listDictionaryTerms();
    const termIds = new Map<string, string>();
    for (const term of snapshot.dictionaryTerms) {
      const byId = terms.find((t) => t.id === term.id);
      const byName = terms.find((t) => t.kind === term.kind && t.canonicalName === term.canonicalName);
      if (byId && (byId.kind !== term.kind || (byName && byId !== byName))) {
        throw new HubError(409, "快照词项 ID 与本地维度或名称冲突。");
      }
      const local = byId ?? byName;
      if (!local || mode === "replace" ||
          (byId && Date.parse(term.updatedAt) > Date.parse(byId.updatedAt))) {
        repo.saveTerm({ ...term, id: local?.id ?? term.id }, Boolean(local));
      }
      termIds.set(term.id, local?.id ?? term.id);
    }
    // 客户文件夹规则要等词项落库后再校验，并把客户 ID 换成本机主键。
    repo.updateSettings({
      ...snapshot.settings,
      customerFolderRules: snapshot.settings.customerFolderRules.map((rule) => ({
        ...rule, customerId: termIds.get(rule.customerId) ?? rule.customerId,
      })),
    });

    // 同名词项或同路径程序可能由两台机器独立创建，保留本机主键并同步改写关联。
    const mapId = (id: string) => termIds.get(id) ?? id;
    const mapSingle = (id: string | null) => id === null ? null : mapId(id);
    function remap(c: ProgramConfig): ProgramConfig {
      return parseConfig({
        plcModelId: mapSingle(c.plcModelId), machineSeriesId: mapSingle(c.machineSeriesId),
        tubeCountId: mapSingle(c.tubeCountId), customerId: mapSingle(c.customerId),
        featureIds: c.featureIds.map(mapId), moduleIds: c.moduleIds.map(mapId),
      });
    }

    const localPrograms = repo.listPrograms();
    const byPath = new Map(localPrograms.map((p) => [p.relativePath, p]));
    const byId = new Map(localPrograms.map((p) => [p.id, p]));
    const programIds = new Map<string, string>();
    for (const p of snapshot.programs) {
      const local = byPath.get(p.relativePath);
      if (byId.has(p.id) && byId.get(p.id) !== local) throw new HubError(409, "程序 ID 对应不同路径。");
      const id = local?.id ?? p.id;
      programIds.set(p.id, id);
      if (local?.verifyStatus === "verified") continue;
      if (local && p.verifyStatus === "auto" && Date.parse(local.updatedAt) >= Date.parse(p.updatedAt)) continue;
      const config = remap(p.config);
      repo.saveProgram(local
        ? { ...local, config, verifyStatus: p.verifyStatus, notes: p.notes, updatedAt: p.updatedAt }
        : { ...p, config });
    }

    const existing = new Set(repo.listExportRecords().map((r) => r.id));
    for (const record of snapshot.exportRecords) {
      const programId = record.programId === null ? null : programIds.get(record.programId);
      check(programId !== undefined, "取用记录引用的程序不存在。");
      if (!existing.has(record.id)) {
        repo.insertRecord({ ...record, programId, configSnapshot: remap(record.configSnapshot) });
      }
    }
    return getDatabaseStats(db);
  });
}
