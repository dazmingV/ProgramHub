import { randomUUID } from "node:crypto";
import {
  COMMON_CUSTOMER_ID, DEFAULT_DICTIONARY_SEEDS, DIMENSION_KINDS, compareCodePoint,
  extractProgramConfig, uniqueSorted, type DictionaryTerm, type DimensionKind,
  type ExportAction, type ExportRecord, type LocalHubSettings, type ProgramConfig, type ProgramRecord,
} from "@program-hub/core";
import { DEFAULT_SETTINGS, type LocalHubDatabase } from "./db.js";
import { rootPath } from "./paths.js";
import type { ScannedProgram } from "./scanner.js";
import {
  bool, check, HubError, integer, name, object, oneOf, relativeKey, serial, string, strings, timestamp,
} from "./validation.js";

const now = () => new Date().toISOString();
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
  constructor(db: LocalHubDatabase) {
    this.sql = db.sqlite;
  }

  transaction<T>(operation: () => T): T {
    this.sql.exec("BEGIN IMMEDIATE");
    try {
      const result = write(operation);
      this.sql.exec("COMMIT");
      return result;
    } catch (error) {
      this.sql.exec("ROLLBACK");
      throw error;
    }
  }

  getSettings(): LocalHubSettings {
    const rows = this.sql.prepare("SELECT key, value FROM settings").all();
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
    return this.sql.prepare("SELECT * FROM dictionary_terms").all().map((r) => ({
      id: String(r.id), kind: r.kind as DimensionKind, canonicalName: String(r.canonical_name),
      aliases: JSON.parse(String(r.aliases_json)), enabled: Boolean(r.enabled), sortOrder: Number(r.sort_order),
      createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    })).sort((a, b) => compareCodePoint(a.kind, b.kind) || a.sortOrder - b.sortOrder ||
      compareCodePoint(a.id, b.id));
  }

  saveTerm(term: DictionaryTerm, update: boolean): DictionaryTerm {
    const values = [term.kind, term.canonicalName, JSON.stringify(term.aliases), term.sortOrder,
      Number(term.enabled), term.createdAt, term.updatedAt, term.id];
    const sql = update
      ? "UPDATE dictionary_terms SET kind=?,canonical_name=?,aliases_json=?,sort_order=?,enabled=?,created_at=?,updated_at=? WHERE id=?"
      : "INSERT INTO dictionary_terms (kind,canonical_name,aliases_json,sort_order,enabled,created_at,updated_at,id) VALUES (?,?,?,?,?,?,?,?)";
    write(() => this.sql.prepare(sql).run(...values));
    return term;
  }

  createDictionaryTerm(input: unknown): DictionaryTerm {
    const time = now();
    return this.saveTerm(parseTerm({ id: randomUUID(), aliases: [], sortOrder: 0, enabled: true,
      ...object(input), createdAt: time, updatedAt: time }), false);
  }

  updateDictionaryTerm(id: string, input: unknown): DictionaryTerm {
    const old = this.listDictionaryTerms().find((item) => item.id === id);
    if (!old) throw new HubError(404, "词项不存在。");
    const term = parseTerm({ ...old, ...object(input), createdAt: old.createdAt, updatedAt: now() });
    check(term.kind === old.kind && term.id === id, "词项 ID 与维度不可修改。");
    return this.saveTerm(term, true);
  }

  deleteDictionaryTerm(id: string) {
    check(id !== COMMON_CUSTOMER_ID, "通用客户禁止删除。");
    const result = write(() => this.sql.prepare("DELETE FROM dictionary_terms WHERE id=?").run(id));
    if (!result.changes) throw new HubError(404, "词项不存在。");
    return { deleted: true };
  }

  seedDefaultDictionaryTerms() {
    return this.transaction(() => {
      const exists = this.sql.prepare("SELECT 1 FROM dictionary_terms WHERE id=? OR (kind=? AND canonical_name=?)");
      let added = 0;
      for (const term of DEFAULT_DICTIONARY_SEEDS) {
        if (exists.get(term.id, term.kind, term.canonicalName)) continue;
        this.createDictionaryTerm(term);
        added++;
      }
      return { added, skipped: DEFAULT_DICTIONARY_SEEDS.length - added };
    });
  }

  applyScanResults(scanned: readonly ScannedProgram[]) {
    return this.transaction(() => {
      const terms = this.listDictionaryTerms();
      const stamp = now();
      const seen = new Set<string>();
      const existing = new Map(this.listPrograms().map((p) => [p.relativePath, p]));
      const refresh = this.sql.prepare(`UPDATE programs SET display_name=?,kind=?,file_count=?,size_bytes=?,
        source_updated_at=?,last_scanned_at=?,availability='available',updated_at=? WHERE id=?`);
      let added = 0;
      for (const item of scanned) {
        const path = relativeKey(item.relativePath);
        if (seen.has(path)) throw new HubError(409, "归一化后存在重复程序路径。");
        seen.add(path);
        const old = existing.get(path);
        if (old) {
          refresh.run(item.displayName, item.kind, item.fileCount, item.sizeBytes,
            item.sourceUpdatedAt, stamp, stamp, old.id);
          existing.delete(path);
        } else {
          this.saveProgram({ ...item, relativePath: path, id: randomUUID(), verifyStatus: "auto",
            availability: "available", config: extractProgramConfig(path, terms), notes: "",
            lastScannedAt: stamp, createdAt: stamp, updatedAt: stamp });
          added++;
        }
      }
      const mark = this.sql.prepare("UPDATE programs SET availability='missing',updated_at=? WHERE id=?");
      for (const old of existing.values()) if (old.availability !== "missing") mark.run(stamp, old.id);
      return { added, updated: seen.size - added, missing: existing.size, totalAvailable: seen.size };
    });
  }

  listPrograms(): ProgramRecord[] {
    const tags = new Map<string, { featureIds: string[]; moduleIds: string[] }>();
    for (const row of this.sql.prepare("SELECT * FROM program_tags").all()) {
      const id = String(row.program_id);
      const group = tags.get(id) ?? { featureIds: [], moduleIds: [] };
      const ids: string[] = row.kind === "feature" ? group.featureIds : group.moduleIds;
      ids.push(String(row.term_id));
      tags.set(id, group);
    }
    return this.sql.prepare("SELECT * FROM programs").all().map((row): ProgramRecord => {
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
    const p = this.listPrograms().find((p) => p.id === id);
    if (!p) throw new HubError(404, "程序不存在。");
    return p;
  }

  saveProgram(p: ProgramRecord): ProgramRecord {
    const c = p.config;
    const kindOf = this.sql.prepare("SELECT kind FROM dictionary_terms WHERE id=?");
    validateDimensions(c, (id) => kindOf.get(id)?.kind);

    this.sql.prepare(`INSERT INTO programs
      (id,relative_path,display_name,kind,availability,verify_status,plc_model_id,machine_series_id,
       tube_count_id,customer_id,notes,file_count,size_bytes,source_updated_at,last_scanned_at,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,kind=excluded.kind,
      availability=excluded.availability,verify_status=excluded.verify_status,plc_model_id=excluded.plc_model_id,
      machine_series_id=excluded.machine_series_id,tube_count_id=excluded.tube_count_id,customer_id=excluded.customer_id,
      notes=excluded.notes,file_count=excluded.file_count,size_bytes=excluded.size_bytes,
      source_updated_at=excluded.source_updated_at,last_scanned_at=excluded.last_scanned_at,updated_at=excluded.updated_at`)
      .run(p.id, p.relativePath, p.displayName, p.kind, p.availability, p.verifyStatus, c.plcModelId,
        c.machineSeriesId, c.tubeCountId, c.customerId, p.notes, p.fileCount, p.sizeBytes,
        p.sourceUpdatedAt, p.lastScannedAt, p.createdAt, p.updatedAt);
    this.sql.prepare("DELETE FROM program_tags WHERE program_id=?").run(p.id);
    const tag = this.sql.prepare("INSERT INTO program_tags (program_id,term_id,kind) VALUES (?,?,?)");
    for (const id of c.featureIds) tag.run(p.id, id, "feature");
    for (const id of c.moduleIds) tag.run(p.id, id, "module");
    return p;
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
  }): ExportRecord {
    const p = this.getProgramById(name(input.programId));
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
    return r;
  }

  getExportRecordById(id: string): ExportRecord {
    const record = this.listExportRecords().find((item) => item.id === id);
    if (!record) throw new HubError(404, "取用记录不存在。");
    return record;
  }

  listExportRecords(query: RecordQuery = {}): ExportRecord[] {
    const from = query.from ? Date.parse(timestamp(query.from)) : -Infinity;
    const to = query.to ? Date.parse(timestamp(query.to)) + (query.to.length === 10 ? 86399999 : 0) : Infinity;
    check(from <= to, "日期范围不合法。");
    const sn = serial(query.serialNumber)?.toLowerCase();
    const keyword = query.keyword?.trim().normalize("NFC").toLowerCase();
    return this.sql.prepare("SELECT * FROM export_records").all().map((r): ExportRecord => ({
      id: String(r.id), programId: r.program_id as string | null,
      relativePathSnapshot: String(r.relative_path_snapshot), displayNameSnapshot: String(r.display_name_snapshot),
      configSnapshot: JSON.parse(String(r.config_snapshot_json)), action: r.action as ExportAction,
      exportPath: r.export_path as string | null, cleanMode: Boolean(r.clean_mode),
      serialNumber: r.serial_number as string | null, notes: String(r.notes), createdAt: String(r.created_at),
    })).filter((r) => {
      const time = Date.parse(r.createdAt);
      return time >= from && time <= to && (!query.action || r.action === query.action)
        && (!sn || r.serialNumber?.toLowerCase().includes(sn))
        && (!keyword || [r.relativePathSnapshot, r.displayNameSnapshot, r.notes, r.serialNumber, r.exportPath]
          .join(" ").normalize("NFC").toLowerCase().includes(keyword));
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || compareCodePoint(a.id, b.id));
  }
}
