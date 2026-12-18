import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { COMMON_CUSTOMER_ID, type LocalHubSettings } from "@program-hub/core";

export const DEFAULT_CLEAN_EXCLUDE_PATTERNS: readonly string[] = [
  "BackUP/**",
  "Simulator/**",
  "STTemp/**",
  "**/*.tmp",
  "**/*.datBAK",
  "**/*.old",
  "**/.DS_Store",
  "**/Thumbs.db",
];

export const DEFAULT_SETTINGS: LocalHubSettings = {
  svnRootPath: "",
  exportRootPath: "",
  ignoredDirs: [],
  defaultCleanExport: true,
  cleanExcludePatterns: DEFAULT_CLEAN_EXCLUDE_PATTERNS,
  customerFolderRules: [],
};

export interface LocalHubDatabase {
  readonly path: string;
  readonly sqlite: DatabaseSync;
  close(): void;
}

export interface DatabaseStats {
  readonly dictionaryTerms: number;
  readonly programs: number;
  readonly availablePrograms: number;
  readonly pendingVerifyPrograms: number;
  readonly programTags: number;
  readonly exportRecords: number;
}

export const resolveDefaultDbPath = (env: Readonly<Record<string, string | undefined>> = process.env): string => {
  const fromEnv = env.PROGRAM_HUB_DB_PATH?.trim();
  if (fromEnv) return fromEnv;
  return join(homedir(), ".program-hub", "data.sqlite");
};

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dictionary_terms (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('plc_model', 'machine_series', 'tube_count', 'customer', 'feature', 'module')),
  canonical_name TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (kind, canonical_name)
);

CREATE TABLE IF NOT EXISTS programs (
  id TEXT PRIMARY KEY,
  relative_path TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('hcp_dir', 'zip_file')),
  availability TEXT NOT NULL CHECK (availability IN ('available', 'missing')),
  verify_status TEXT NOT NULL CHECK (verify_status IN ('auto', 'verified')),
  plc_model_id TEXT REFERENCES dictionary_terms(id) ON DELETE RESTRICT,
  machine_series_id TEXT REFERENCES dictionary_terms(id) ON DELETE RESTRICT,
  tube_count_id TEXT REFERENCES dictionary_terms(id) ON DELETE RESTRICT,
  customer_id TEXT REFERENCES dictionary_terms(id) ON DELETE RESTRICT,
  notes TEXT NOT NULL DEFAULT '',
  file_count INTEGER NOT NULL DEFAULT 0 CHECK (file_count >= 0),
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  source_updated_at TEXT NOT NULL,
  last_scanned_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS program_tags (
  program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  term_id TEXT NOT NULL REFERENCES dictionary_terms(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('feature', 'module')),
  PRIMARY KEY (program_id, term_id)
);

CREATE TABLE IF NOT EXISTS export_records (
  id TEXT PRIMARY KEY,
  program_id TEXT REFERENCES programs(id) ON DELETE SET NULL,
  relative_path_snapshot TEXT NOT NULL,
  display_name_snapshot TEXT NOT NULL,
  config_snapshot_json TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('reveal', 'export_zip', 'record_only')),
  export_path TEXT,
  clean_mode INTEGER NOT NULL DEFAULT 1 CHECK (clean_mode IN (0, 1)),
  serial_number TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_programs_availability ON programs (availability);
CREATE INDEX IF NOT EXISTS idx_programs_verify_status ON programs (verify_status);
CREATE INDEX IF NOT EXISTS idx_programs_dims ON programs (plc_model_id, machine_series_id, tube_count_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_program_tags_term ON program_tags (term_id);
CREATE INDEX IF NOT EXISTS idx_export_records_sn ON export_records (serial_number);
CREATE INDEX IF NOT EXISTS idx_export_records_created ON export_records (created_at DESC);
`;

const seedDefaults = (sqlite: DatabaseSync): void => {
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO dictionary_terms
       (id, kind, canonical_name, aliases_json, sort_order, enabled, created_at, updated_at)
       VALUES (?, 'customer', '通用', '["标准","通用程序"]', 0, 1, ?, ?)`,
    )
    .run(COMMON_CUSTOMER_ID, now, now);

  const upsertSetting = sqlite.prepare(
    `INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`,
  );
  upsertSetting.run("svnRootPath", JSON.stringify(DEFAULT_SETTINGS.svnRootPath), now);
  upsertSetting.run("exportRootPath", JSON.stringify(DEFAULT_SETTINGS.exportRootPath), now);
  upsertSetting.run("ignoredDirs", JSON.stringify(DEFAULT_SETTINGS.ignoredDirs), now);
  upsertSetting.run("defaultCleanExport", JSON.stringify(DEFAULT_SETTINGS.defaultCleanExport), now);
  upsertSetting.run("cleanExcludePatterns", JSON.stringify(DEFAULT_SETTINGS.cleanExcludePatterns), now);
  upsertSetting.run("customerFolderRules", JSON.stringify(DEFAULT_SETTINGS.customerFolderRules), now);
};

export const openLocalDatabase = (dbPath: string = resolveDefaultDbPath()): LocalHubDatabase => {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec("PRAGMA foreign_keys = ON;");
  if (dbPath !== ":memory:") {
    sqlite.exec("PRAGMA journal_mode = WAL;");
  }
  sqlite.exec("PRAGMA busy_timeout = 5000;");
  // SQLite 内置 lower 只处理 ASCII。保留 Unicode 搜索及旧快照带时区时间的语义。
  sqlite.function("hub_lower", { deterministic: true }, (s) => String(s).toLowerCase());
  sqlite.function("hub_search", { deterministic: true }, (s) => String(s).normalize("NFC").toLowerCase());
  sqlite.function("hub_iso", { deterministic: true }, (s) => new Date(String(s)).toISOString());
  sqlite.exec(SCHEMA_SQL);
  seedDefaults(sqlite);

  return {
    path: dbPath,
    sqlite,
    close: () => sqlite.close(),
  };
};

const countRows = (sqlite: DatabaseSync, table: string): number => {
  const row = sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as
    | { count: number }
    | undefined;
  return row?.count ?? 0;
};

export function getDatabaseStats(db: LocalHubDatabase): DatabaseStats {
  const totals = db.sqlite.prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN availability='available' THEN 1 ELSE 0 END) AS available,
    SUM(CASE WHEN availability='available' AND verify_status='auto' THEN 1 ELSE 0 END) AS pending
    FROM programs`).get();
  return {
    dictionaryTerms: countRows(db.sqlite, "dictionary_terms"),
    programs: Number(totals?.total ?? 0),
    availablePrograms: Number(totals?.available ?? 0),
    pendingVerifyPrograms: Number(totals?.pending ?? 0),
    programTags: countRows(db.sqlite, "program_tags"),
    exportRecords: countRows(db.sqlite, "export_records"),
  };
}
