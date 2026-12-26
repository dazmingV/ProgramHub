import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  COMMON_CUSTOMER_ID, DEFAULT_DICTIONARY_SEEDS, DIMENSION_KINDS, compareCodePoint,
  extractProgramConfig, inferCustomerName, uniqueSorted, type DictionaryTerm, type DimensionKind,
  type ExportAction, type ExportRecord, type LocalHubSettings, type ProgramConfig, type ProgramRecord,
} from "@program-hub/core";
import { DEFAULT_SETTINGS, type LocalHubDatabase } from "./db.js";
import { invalidateIndex } from "./index-cache.js";
import { inside, rootPath } from "./paths.js";
import type { ScanCache, ScannedProgram } from "./scanner.js";
import {
  bool, check, HubError, integer, name, object, oneOf, relativeKey, serial, string, strings, timestamp,
} from "./validation.js";

const now = () => new Date().toISOString();
// 历史快照可能使用带偏移的时间，SN 也允许非 ASCII。首次查询检查已有索引，之后按写入维护。
const legacyDates = new WeakMap<LocalHubDatabase, boolean>();
const unicodeSerials = new WeakMap<LocalHubDatabase, boolean>();
const nullableId = (id: unknown) => id === null ? null : name(id);
export const actions = ["reveal", "export_zip", "record_only"] as const;

export function parseConfig(input: unknown): ProgramConfig {
  const c = object(input);
  return {
    plcModelId: nullableId(c.plcModelId), machineSeriesId: nullableId(c.machineSeriesId),
    tubeCountId: nullableId(c.tubeCountId), customerId: nullableId(c.customerId),
    featureIds: uniqueSorted(strings(c.featureIds)), moduleIds: uniqueSorted(strings(c.moduleIds)),
  };
}

export function validateDimensions(c: ProgramConfig, kindOf: (id: string) => unknown) {
  const validate = (id: string | null, kind: DimensionKind) => {
    check(id === null || kindOf(id) === kind, "配置引用了不存在或维度不匹配的词项。");
  };
  validate(c.plcModelId, "plc_model");
  validate(c.machineSeriesId, "machine_series");
  validate(c.tubeCountId, "tube_count");
  validate(c.customerId, "customer");
  for (const id of c.featureIds) validate(id, "feature");
  for (const id of c.moduleIds) validate(id, "module");
}

export function parseTerm(input: unknown): DictionaryTerm {
  const t = object(input);
  const term = {
    id: name(t.id), kind: oneOf(t.kind, DIMENSION_KINDS), canonicalName: name(t.canonicalName),
    aliases: [...new Set(strings(t.aliases))], sortOrder: integer(t.sortOrder), enabled: bool(t.enabled),
    createdAt: timestamp(t.createdAt), updatedAt: timestamp(t.updatedAt),
  };
  check(term.id !== COMMON_CUSTOMER_ID ||
    (term.kind === "customer" && term.canonicalName === "通用" && term.enabled),
  "通用客户禁止改名、变更类型或停用。");
  return term;
}

export interface RecordQuery {
  serialNumber?: string;
  keyword?: string;
  action?: ExportAction;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

function write<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/u.test(error.message)) {
      throw new HubError(409, "ID、同维度词项名称或程序相对路径重复。");
    }
    if (error instanceof Error && /FOREIGN KEY constraint failed/u.test(error.message)) {
      throw new HubError(409, "记录仍被引用或关联对象不存在。");
    }
    throw error;
  }
}

export class Repository {
  private readonly sql;
  constructor(private readonly db: LocalHubDatabase) {
    this.sql = db.sqlite;
  }

  transaction<T>(operation: () => T): T {
    this.sql.exec("BEGIN IMMEDIATE");
    try {
      const result = write(operation);
      this.sql.exec("COMMIT");
      invalidateIndex(this.db);
      return result;
    } catch (error) {
      this.sql.exec("ROLLBACK");
      throw error;
    }
  }

  getSettings(): LocalHubSettings {
    const rows = this.sql.prepare("SELECT key, value FROM settings").all()
      .filter((r) => Object.hasOwn(DEFAULT_SETTINGS, String(r.key)));
    return { ...DEFAULT_SETTINGS, ...Object.fromEntries(rows.map((r) =>
      [r.key, JSON.parse(String(r.value))])) };
  }

  updateSettings(input: unknown): LocalHubSettings {
    const patch = object(input);
    for (const key of Object.keys(patch)) check(Object.hasOwn(DEFAULT_SETTINGS, key), "未知设置项。");
    const values = { ...this.getSettings(), ...patch };
    const settings: LocalHubSettings = {
      svnRootPath: values.svnRootPath === "" ? "" : rootPath(values.svnRootPath),
      exportRootPath: values.exportRootPath === "" ? "" : rootPath(values.exportRootPath),
      ignoredDirs: uniqueSorted(strings(values.ignoredDirs).map(relativeKey)),
      defaultCleanExport: bool(values.defaultCleanExport),
      cleanExcludePatterns: strings(values.cleanExcludePatterns),
    };
    if (settings.exportRootPath) {
      if (settings.svnRootPath) {
        check(
          settings.exportRootPath !== settings.svnRootPath && !inside(settings.svnRootPath, settings.exportRootPath),
          "导出目录不能设在 SVN 根目录内。",
        );
      }
      let ancestor = settings.exportRootPath;
      while (!lstatSync(ancestor, { throwIfNoEntry: false }) && dirname(ancestor) !== ancestor) {
        ancestor = dirname(ancestor);
      }
      if (lstatSync(ancestor, { throwIfNoEntry: false })) {
        for (let parent = ancestor; ; parent = dirname(parent)) {
          check(!lstatSync(join(parent, ".svn"), { throwIfNoEntry: false }), "禁止将导出目录设在 SVN 工作副本内。");
          if (dirname(parent) === parent) break;
        }
      }
    }
    const update = this.sql.prepare("UPDATE settings SET value=?, updated_at=? WHERE key=?");
    const save = () => {
      for (const [key, value] of Object.entries(settings)) {
        if (Object.hasOwn(patch, key)) update.run(JSON.stringify(value), now(), key);
      }
      return settings;
    };
    return this.sql.isTransaction ? save() : this.transaction(save);
  }

  listDictionaryTerms(): DictionaryTerm[] {
    return this.sql.prepare("SELECT * FROM dictionary_terms").all().map(readTerm).sort((a, b) =>
      compareCodePoint(a.kind, b.kind)
      || a.sortOrder - b.sortOrder
      || (a.id === COMMON_CUSTOMER_ID ? -1 : b.id === COMMON_CUSTOMER_ID ? 1 : 0)
      || compareCodePoint(a.canonicalName, b.canonicalName)
      || compareCodePoint(a.id, b.id));
  }

  saveTerm(term: DictionaryTerm, update: boolean): DictionaryTerm {
    const values = [term.kind, term.canonicalName, JSON.stringify(term.aliases), term.sortOrder,
      Number(term.enabled), term.createdAt, term.updatedAt, term.id];
    const sql = update
      ? "UPDATE dictionary_terms SET kind=?,canonical_name=?,aliases_json=?,sort_order=?,enabled=?,created_at=?,updated_at=? WHERE id=?"
      : "INSERT INTO dictionary_terms (kind,canonical_name,aliases_json,sort_order,enabled,created_at,updated_at,id) VALUES (?,?,?,?,?,?,?,?)";
    write(() => this.sql.prepare(sql).run(...values));
    if (!this.sql.isTransaction) invalidateIndex(this.db);
    return term;
  }

  createDictionaryTerm(input: unknown): DictionaryTerm {
    const time = now();
    return this.saveTerm(parseTerm({ id: randomUUID(), aliases: [], sortOrder: 0, enabled: true,
      ...object(input), createdAt: time, updatedAt: time }), false);
  }

  updateDictionaryTerm(id: string, input: unknown): DictionaryTerm {
    const row = this.sql.prepare("SELECT * FROM dictionary_terms WHERE id=?").get(id);
    if (!row) throw new HubError(404, "词项不存在。");
    const old = readTerm(row);
    const term = parseTerm({ ...old, ...object(input), createdAt: old.createdAt, updatedAt: now() });
    check(term.kind === old.kind && term.id === id, "词项 ID 与维度不可修改。");
    return this.saveTerm(term, true);
  }

  deleteDictionaryTerm(id: string) {
    check(id !== COMMON_CUSTOMER_ID, "通用客户禁止删除。");
    const result = write(() => this.sql.prepare("DELETE FROM dictionary_terms WHERE id=?").run(id));
    if (!result.changes) throw new HubError(404, "词项不存在。");
    if (!this.sql.isTransaction) invalidateIndex(this.db);
    return { deleted: true };
  }

  seedDefaultDictionaryTerms() {
    return this.transaction(() => {
      const byId = this.sql.prepare("SELECT * FROM dictionary_terms WHERE id=?");
      const byName = this.sql.prepare("SELECT 1 FROM dictionary_terms WHERE kind=? AND canonical_name=?");
      const updateAliases = this.sql.prepare("UPDATE dictionary_terms SET aliases_json=?,updated_at=? WHERE id=?");
      let added = 0;
      const stamp = now();
      for (const term of DEFAULT_DICTIONARY_SEEDS) {
        const row = byId.get(term.id);
        if (row) {
          const existing = readTerm(row);
          const merged = [...new Set([...existing.aliases, ...term.aliases])];
          if (merged.length > existing.aliases.length) {
            updateAliases.run(JSON.stringify(merged), stamp, term.id);
          }
          continue;
        }
        if (byName.get(term.kind, term.canonicalName)) continue;
        this.createDictionaryTerm(term);
        added++;
      }
      return { added, skipped: DEFAULT_DICTIONARY_SEEDS.length - added, ...this.supplementTags() };
    });
  }

  reextractPrograms() {
    return this.transaction(() => this.supplementTags());
  }

  // 先收集独立的客户名，再用同一份词典匹配整批路径，结果不依赖扫描顺序。
  private programExtractor(paths: readonly string[]) {
    const terms = this.listDictionaryTerms();
    const customers = terms.filter((term) => term.kind === "customer");
    const reserved = new Set(customers.flatMap((term) => [term.canonicalName, ...term.aliases])
      .map((word) => word.toLowerCase()));

    const names = new Set<string>();
    for (const path of paths) {
      const candidate = inferCustomerName(path);
      if (!candidate || reserved.has(candidate.toLowerCase())) continue;
      if (extractProgramConfig(path, customers).customerId) continue;
      names.add(candidate);
      reserved.add(candidate.toLowerCase());
    }
    for (const canonicalName of names) {
      const term = this.createDictionaryTerm({ kind: "customer", canonicalName });
      customers.push(term);
      terms.push(term);
    }
    return (path: string, customerOnly = false) =>
      extractProgramConfig(path, customerOnly ? customers : terms);
  }

  // 与词典导入共用同一事务。只补空字段、缺少的关联，以及将因拼接错标的单管数升级为区间管数。
  private supplementTags() {
    const programs = this.listPrograms().filter((p) => p.verifyStatus === "auto" && p.availability === "available");
    const extract = this.programExtractor(programs.filter((p) => !p.config.customerId).map((p) => p.relativePath));
    const tubeNames = new Map(
      this.listDictionaryTerms()
        .filter((t) => t.kind === "tube_count")
        .map((t) => [t.id, t.canonicalName]),
    );
    const shouldUpgradeTube = (oldId: string | null, newId: string | null): boolean => {
      if (oldId === null || newId === null || oldId === newId) return false;
      const oldName = tubeNames.get(oldId) ?? "";
      const newName = tubeNames.get(newId) ?? "";
      return /^\d+T$/u.test(oldName) && newName.endsWith("-" + oldName);
    };
    const update = this.sql.prepare(`UPDATE programs SET
      plc_model_id=?, machine_series_id=?, tube_count_id=?, customer_id=?, updated_at=? WHERE id=?`);
    const insert = this.sql.prepare("INSERT INTO program_tags (program_id,term_id,kind) VALUES (?,?,?)");
    const stamp = now();
    let supplemented = 0;
    for (const p of programs) {
      const current = p.config;
      const found = extract(p.relativePath);
      const features = found.featureIds.filter((id) => !current.featureIds.includes(id));
      const modules = found.moduleIds.filter((id) => !current.moduleIds.includes(id));
      const upgradeTube = shouldUpgradeTube(current.tubeCountId, found.tubeCountId);
      const nextPlc = current.plcModelId ?? found.plcModelId;
      const nextSeries = current.machineSeriesId ?? found.machineSeriesId;
      const nextTube = upgradeTube ? found.tubeCountId : (current.tubeCountId ?? found.tubeCountId);
      const nextCustomer = current.customerId ?? found.customerId;
      const singleChanged = nextPlc !== current.plcModelId || nextSeries !== current.machineSeriesId ||
        nextTube !== current.tubeCountId || nextCustomer !== current.customerId;
      if (!singleChanged && !features.length && !modules.length) continue;
      update.run(nextPlc, nextSeries, nextTube, nextCustomer, stamp, p.id);
      for (const id of features) insert.run(p.id, id, "feature");
      for (const id of modules) insert.run(p.id, id, "module");
      supplemented++;
    }
    return { supplemented };
  }

  getScanCache(): ScanCache | undefined {
    const row = this.sql.prepare("SELECT value FROM settings WHERE key='scanCache'").get();
    return row ? JSON.parse(String(row.value)) : undefined;
  }

  applyScanResults(scanned: readonly ScannedProgram[], cache?: ScanCache) {
    return this.transaction(() => {
      const stamp = now();
      const seen = new Set<string>();
      const existing = new Map(this.sql.prepare(`SELECT id,relative_path,display_name,kind,file_count,size_bytes,
        source_updated_at,availability,verify_status,customer_id FROM programs`).all().map((p) => [String(p.relative_path), p]));
      const candidates: string[] = [];
      for (const item of scanned) {
        const path = relativeKey(item.relativePath);
        if (seen.has(path)) throw new HubError(409, "归一化后存在重复程序路径。");
        seen.add(path);
        const old = existing.get(path);
        if (!old || (old.customer_id === null && old.verify_status === "auto")) candidates.push(path);
      }
      const extract = this.programExtractor(candidates);
      const insert = this.programWriter(true);
      const fillCustomer = this.sql.prepare("UPDATE programs SET customer_id=?,updated_at=? WHERE id=? AND customer_id IS NULL");
      const refresh = this.sql.prepare(`UPDATE programs SET display_name=?,kind=?,file_count=?,size_bytes=?,
        source_updated_at=?,last_scanned_at=?,availability='available',updated_at=? WHERE id=?`);
      let added = 0;
      for (const item of scanned) {
        const path = relativeKey(item.relativePath);
        const old = existing.get(path);
        if (old) {
          if (old.customer_id === null && old.verify_status === "auto") {
            const { customerId } = extract(path, true);
            if (customerId) fillCustomer.run(customerId, stamp, String(old.id));
          }
          if (old.availability !== "available" || old.display_name !== item.displayName || old.kind !== item.kind ||
              old.file_count !== item.fileCount || old.size_bytes !== item.sizeBytes ||
              old.source_updated_at !== item.sourceUpdatedAt) {
            refresh.run(item.displayName, item.kind, item.fileCount, item.sizeBytes,
              item.sourceUpdatedAt, stamp, stamp, String(old.id));
          }
          existing.delete(path);
        } else {
          insert({ ...item, relativePath: path, id: randomUUID(), verifyStatus: "auto",
            availability: "available", config: extract(path), notes: "",
            lastScannedAt: stamp, createdAt: stamp, updatedAt: stamp });
          added++;
        }
      }
      const mark = this.sql.prepare("UPDATE programs SET availability='missing',updated_at=? WHERE id=?");
      for (const old of existing.values()) if (old.availability !== "missing") mark.run(stamp, String(old.id));
      if (cache) {
        this.sql.prepare(`INSERT INTO settings(key,value,updated_at) VALUES('scanCache',?,?)
          ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at
          WHERE value<>excluded.value`).run(JSON.stringify(cache), stamp);
      } else {
        this.sql.exec("DELETE FROM settings WHERE key='scanCache'");
      }
      return { added, updated: seen.size - added, missing: existing.size, totalAvailable: seen.size };
    });
  }

  listPrograms(): ProgramRecord[] {
    return this.readPrograms();
  }

  private readPrograms(programId?: string): ProgramRecord[] {
    const params = programId === undefined ? [] : [programId];
    const tagSQL = "SELECT * FROM program_tags" + (params.length ? " WHERE program_id=?" : "");
    const programSQL = "SELECT * FROM programs" + (params.length ? " WHERE id=?" : "");
    const tags = new Map<string, { featureIds: string[]; moduleIds: string[] }>();
    for (const row of this.sql.prepare(tagSQL).all(...params)) {
      const id = String(row.program_id);
      const group = tags.get(id) ?? { featureIds: [], moduleIds: [] };
      const ids: string[] = row.kind === "feature" ? group.featureIds : group.moduleIds;
      ids.push(String(row.term_id));
      tags.set(id, group);
    }
    return this.sql.prepare(programSQL).all(...params).map((row): ProgramRecord => {
      const id = String(row.id);
      const group = tags.get(id);
      return {
        id, relativePath: String(row.relative_path), displayName: String(row.display_name),
        kind: row.kind as ProgramRecord["kind"], availability: row.availability as ProgramRecord["availability"],
        verifyStatus: row.verify_status as ProgramRecord["verifyStatus"], notes: String(row.notes),
        config: {
          plcModelId: row.plc_model_id as string | null, machineSeriesId: row.machine_series_id as string | null,
          tubeCountId: row.tube_count_id as string | null, customerId: row.customer_id as string | null,
          featureIds: group?.featureIds.sort(compareCodePoint) ?? [],
          moduleIds: group?.moduleIds.sort(compareCodePoint) ?? [],
        },
        fileCount: Number(row.file_count), sizeBytes: Number(row.size_bytes),
        sourceUpdatedAt: String(row.source_updated_at), lastScannedAt: String(row.last_scanned_at),
        createdAt: String(row.created_at), updatedAt: String(row.updated_at),
      };
    }).sort((a, b) => compareCodePoint(a.relativePath, b.relativePath));
  }

  getProgramById(id: string): ProgramRecord {
    const [p] = this.readPrograms(id);
    if (!p) throw new HubError(404, "程序不存在。");
    return p;
  }

  saveProgram(p: ProgramRecord): ProgramRecord {
    const kindOf = this.sql.prepare("SELECT kind FROM dictionary_terms WHERE id=?");
    validateDimensions(p.config, (id) => kindOf.get(id)?.kind);
    this.programWriter(false)(p);
    if (!this.sql.isTransaction) invalidateIndex(this.db);
    return p;
  }

  private programWriter(newOnly: boolean) {
    const upsert = this.sql.prepare(`INSERT INTO programs
      (id,relative_path,display_name,kind,availability,verify_status,plc_model_id,machine_series_id,
       tube_count_id,customer_id,notes,file_count,size_bytes,source_updated_at,last_scanned_at,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,kind=excluded.kind,
      availability=excluded.availability,verify_status=excluded.verify_status,plc_model_id=excluded.plc_model_id,
      machine_series_id=excluded.machine_series_id,tube_count_id=excluded.tube_count_id,customer_id=excluded.customer_id,
      notes=excluded.notes,file_count=excluded.file_count,size_bytes=excluded.size_bytes,
      source_updated_at=excluded.source_updated_at,last_scanned_at=excluded.last_scanned_at,updated_at=excluded.updated_at`);
    const clear = this.sql.prepare("DELETE FROM program_tags WHERE program_id=?");
    const tag = this.sql.prepare("INSERT INTO program_tags (program_id,term_id,kind) VALUES (?,?,?)");
    return (p: ProgramRecord) => {
      const c = p.config;
      upsert.run(p.id, p.relativePath, p.displayName, p.kind, p.availability, p.verifyStatus, c.plcModelId,
        c.machineSeriesId, c.tubeCountId, c.customerId, p.notes, p.fileCount, p.sizeBytes,
        p.sourceUpdatedAt, p.lastScannedAt, p.createdAt, p.updatedAt);
      if (!newOnly) clear.run(p.id);
      for (const id of c.featureIds) tag.run(p.id, id, "feature");
      for (const id of c.moduleIds) tag.run(p.id, id, "module");
    };
  }

  updateProgramConfig(id: string, input: unknown): ProgramRecord {
    const patch = object(input);
    return this.transaction(() => {
      const old = this.getProgramById(id);
      const config = parseConfig({ ...old.config, ...(patch.config === undefined ? patch : object(patch.config)) });
      return this.saveProgram({ ...old, config, updatedAt: now(),
        notes: patch.notes === undefined ? old.notes : string(patch.notes),
        verifyStatus: patch.verifyStatus === undefined ? old.verifyStatus : oneOf(patch.verifyStatus, ["auto", "verified"]),
      });
    });
  }

  createExportRecord(input: {
    programId: string; action?: ExportAction; exportPath?: string | null; cleanMode?: boolean;
    serialNumber?: string | null; notes?: string;
  }, snapshot?: ProgramRecord): ExportRecord {
    const id = name(input.programId);
    const p = snapshot ?? this.getProgramById(id);
    check(p.id === id, "取用记录与程序不一致。");
    return this.insertRecord({
      id: randomUUID(), programId: p.id, action: oneOf(input.action ?? "record_only", actions),
      relativePathSnapshot: p.relativePath, displayNameSnapshot: p.displayName, configSnapshot: p.config,
      exportPath: input.exportPath ?? null, cleanMode: bool(input.cleanMode ?? false),
      serialNumber: serial(input.serialNumber), notes: string(input.notes ?? ""), createdAt: now(),
    });
  }

  insertRecord(r: ExportRecord): ExportRecord {
    this.sql.prepare(`INSERT INTO export_records
      (id,program_id,relative_path_snapshot,display_name_snapshot,config_snapshot_json,action,export_path,
       clean_mode,serial_number,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(r.id, r.programId, r.relativePathSnapshot, r.displayNameSnapshot, JSON.stringify(r.configSnapshot),
        r.action, r.exportPath, Number(r.cleanMode), r.serialNumber, r.notes, r.createdAt);
    if (r.serialNumber && Buffer.byteLength(r.serialNumber) !== r.serialNumber.length) unicodeSerials.set(this.db, true);
    if (r.createdAt !== new Date(r.createdAt).toISOString()) legacyDates.set(this.db, true);
    return r;
  }

  getExportRecordById(id: string): ExportRecord {
    const record = this.sql.prepare("SELECT * FROM export_records WHERE id=?").get(id);
    if (!record) throw new HubError(404, "取用记录不存在。");
    return readRecord(record);
  }

  listExportRecords(query: RecordQuery = {}): ExportRecord[] {
    const from = query.from ? Date.parse(timestamp(query.from)) : -Infinity;
    const to = query.to ? Date.parse(timestamp(query.to)) + (query.to.length === 10 ? 86399999 : 0) : Infinity;
    check(from <= to, "日期范围不合法。");
    const sn = serial(query.serialNumber)?.toLowerCase();
    const keyword = query.keyword?.trim().normalize("NFC").toLowerCase();
    const where: string[] = [];
    const args: (string | number)[] = [];
    // 先在 SN 覆盖索引上查候选，保留原有的字面子串匹配（包括 % 和 _）。
    if (sn) {
      if (!unicodeSerials.has(this.db)) {
        unicodeSerials.set(this.db, !!this.sql.prepare(`SELECT 1 FROM export_records INDEXED BY idx_export_records_sn
          WHERE octet_length(serial_number) <> length(serial_number) LIMIT 1`).get());
      }
      const unicode = unicodeSerials.get(this.db);
      const match = unicode ? "instr(hub_lower(serial_number), ?) > 0" : "serial_number LIKE ? ESCAPE '!'";
      where.push(`rowid IN (SELECT rowid FROM export_records INDEXED BY idx_export_records_sn
        WHERE serial_number IS NOT NULL AND ${match})`);
      args.push(unicode ? sn : "%" + sn.replace(/[!%_]/gu, "!$&") + "%");
    }
    if (query.action) { where.push("action=?"); args.push(query.action); }
    if (!legacyDates.has(this.db)) {
      legacyDates.set(this.db, !!this.sql.prepare(`SELECT 1 FROM export_records
        WHERE created_at NOT GLOB '????-??-??T??:??:??.???Z' LIMIT 1`).get());
    }
    const created = legacyDates.get(this.db) ? "hub_iso(created_at)" : "created_at";
    if (query.from) { where.push(created + " >= ?"); args.push(new Date(from).toISOString()); }
    if (query.to) { where.push(created + " <= ?"); args.push(new Date(to).toISOString()); }
    if (keyword) {
      where.push(`instr(hub_search(relative_path_snapshot || ' ' || display_name_snapshot || ' ' ||
        notes || ' ' || coalesce(serial_number,'') || ' ' || coalesce(export_path,'')), ?) > 0`);
      args.push(keyword);
    }
    for (const n of [query.limit, query.offset]) {
      if (n !== undefined) check(integer(n) >= 0, "分页参数必须是非负整数。");
    }
    const condition = where.length ? " WHERE " + where.join(" AND ") : "";
    return this.sql.prepare(`SELECT * FROM export_records${condition}
      ORDER BY ${created} DESC, id ASC LIMIT ? OFFSET ?`)
      .all(...args, query.limit ?? -1, query.offset ?? 0).map(readRecord);
  }
}

function readTerm(r: Record<string, unknown>): DictionaryTerm {
  return {
    id: String(r.id), kind: r.kind as DimensionKind, canonicalName: String(r.canonical_name),
    aliases: JSON.parse(String(r.aliases_json)), enabled: Boolean(r.enabled), sortOrder: Number(r.sort_order),
    createdAt: String(r.created_at), updatedAt: String(r.updated_at),
  };
}

function readRecord(r: Record<string, unknown>): ExportRecord {
  return {
    id: String(r.id), programId: r.program_id as string | null,
    relativePathSnapshot: String(r.relative_path_snapshot), displayNameSnapshot: String(r.display_name_snapshot),
    configSnapshot: JSON.parse(String(r.config_snapshot_json)), action: r.action as ExportAction,
    exportPath: r.export_path as string | null, cleanMode: Boolean(r.clean_mode),
    serialNumber: r.serial_number as string | null, notes: String(r.notes), createdAt: String(r.created_at),
  };
}
