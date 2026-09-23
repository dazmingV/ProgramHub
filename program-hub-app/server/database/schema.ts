/* eslint-disable */
/** auto generated, do not edit */
import { sql } from 'drizzle-orm';
import { bigint, boolean, foreignKey, index, integer, jsonb, pgTable, text, uniqueIndex, varchar, customType } from "drizzle-orm/pg-core"

export const customTimestamptz = customType<{
  data: Date;
  driverData: string;
  config: { precision?: number };
}>({
  dataType(config) {
    const precision = typeof config?.precision !== 'undefined'
      ? ` (${config.precision})`
      : '';
    return `timestamptz${precision}`;
  },
  toDriver(value: Date | string | number) {
    if (value == null) return value as any;
    if (typeof value === 'number') return new Date(value).toISOString();
    if (typeof value === 'string') return value;
    if (value instanceof Date) return value.toISOString();
    throw new Error('Invalid timestamp value');
  },
  fromDriver(value: string | Date): Date {
    if (value instanceof Date) return value;
    return new Date(value);
  },
});

export const userProfile = customType<{
  data: string;
  driverData: string;
}>({
  dataType() {
    return 'user_profile';
  },
  toDriver(value: string) {
    return sql`ROW(${value})::user_profile`;
  },
  fromDriver(value: string) {
    const [userId] = value.slice(1, -1).split(',');
    return userId.trim();
  },
});

export type FileAttachment = {
  bucket_id: string;
  file_path: string;
};

export const fileAttachment = customType<{
  data: FileAttachment;
  driverData: string;
}>({
  dataType() {
    return 'file_attachment';
  },
  toDriver(value: FileAttachment) {
    return sql`ROW(${value.bucket_id},${value.file_path})::file_attachment`;
  },
  fromDriver(value: string): FileAttachment {
    const [bucketId, filePath] = value.slice(1, -1).split(',');
    return { bucket_id: bucketId.trim(), file_path: filePath.trim() };
  },
});

export function escapeLiteral(str: string): string {
  return "'" + str.replace(/'/g, "''") + "'";
}

export const userProfileArray = customType<{
  data: string[];
  driverData: string;
}>({
  dataType() {
    return 'user_profile[]';
  },
  toDriver(value: string[]) {
    if (!value || value.length === 0) {
      return sql`'{}'::user_profile[]`;
    }
    const elements = value.map(id => `ROW(${escapeLiteral(id)})::user_profile`).join(',');
    return sql.raw(`ARRAY[${elements}]::user_profile[]`);
  },
  fromDriver(value: string): string[] {
    if (!value || value === '{}') return [];
    const inner = value.slice(1, -1);
    const matches = inner.match(/\([^)]*\)/g) || [];
    return matches.map(m => m.slice(1, -1).split(',')[0].trim());
  },
});

export const fileAttachmentArray = customType<{
  data: FileAttachment[];
  driverData: string;
}>({
  dataType() {
    return 'file_attachment[]';
  },
  toDriver(value: FileAttachment[]) {
    if (!value || value.length === 0) {
      return sql`'{}'::file_attachment[]`;
    }
    const elements = value.map(f =>
      `ROW(${escapeLiteral(f.bucket_id)},${escapeLiteral(f.file_path)})::file_attachment`
    ).join(',');
    return sql.raw(`ARRAY[${elements}]::file_attachment[]`);
  },
  fromDriver(value: string): FileAttachment[] {
    if (!value || value === '{}') return [];
    const inner = value.slice(1, -1);
    const matches = inner.match(/\([^)]*\)/g) || [];
    return matches.map(m => {
      const [bucketId, filePath] = m.slice(1, -1).split(',');
      return { bucket_id: bucketId.trim(), file_path: filePath.trim() };
    });
  },
});

export const publishItem = pgTable("publish_item", {
  id: varchar("id", { length: 64 }).primaryKey(),
  batchId: varchar("batch_id", { length: 64 }).notNull(),
  path: text("path").notNull(),
  fromPath: text("from_path"),
  action: varchar("action", { length: 16 }).notNull(),
  sha256: varchar("sha256", { length: 64 }),
  sizeBytes: bigint("size_bytes", { mode: 'number' }),
  sourceTime: customTimestamptz("source_time", { precision: 6 }),
  parseStatus: varchar("parse_status", { length: 32 }).notNull(),
  programId: varchar("program_id", { length: 64 }),
  fileRevisionId: varchar("file_revision_id", { length: 64 }),
  errorCode: varchar("error_code", { length: 64 }),
  renameConfirmed: boolean("rename_confirmed").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("publish_item_batch_index").on(table.batchId),
  foreignKey({
    columns: [table.batchId],
    foreignColumns: [publishBatch.id],
    name: "publish_item_batch_id_fkey",
  }).onDelete("cascade"),
]);

export const publishBatch = pgTable("publish_batch", {
  id: varchar("id", { length: 64 }).primaryKey(),
  publisherId: varchar("publisher_id", { length: 128 }).notNull(),
  repositoryId: varchar("repository_id", { length: 128 }).notNull(),
  repositoryRelativePath: text("repository_relative_path").notNull(),
  svnRevision: varchar("svn_revision", { length: 64 }).notNull(),
  manifestHash: varchar("manifest_hash", { length: 64 }).notNull(),
  previousManifestHash: varchar("previous_manifest_hash", { length: 64 }),
  status: varchar("status", { length: 16 }).notNull(),
  manifest: jsonb("manifest").notNull(),
  committedAt: customTimestamptz("committed_at", { precision: 6 }),
  errorCode: varchar("error_code", { length: 64 }),
  errorMessage: text("error_message"),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: customTimestamptz("updated_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("publish_batch_idempotency_unique").on(table.publisherId, table.repositoryId, table.manifestHash),
  index("publish_batch_repository_status_index").on(table.repositoryId, table.status, table.committedAt),
]);

export const downloadRecord = pgTable("download_record", {
  id: varchar("id", { length: 64 }).primaryKey(),
  requestId: varchar("request_id", { length: 100 }).notNull(),
  event: varchar("event", { length: 32 }).notNull().default('download_requested'),
  miaodaUserId: varchar("miaoda_user_id", { length: 128 }).notNull(),
  programId: varchar("program_id", { length: 64 }).notNull(),
  fileRevisionId: varchar("file_revision_id", { length: 64 }).notNull(),
  requestedAt: customTimestamptz("requested_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  serialNumber: varchar("serial_number", { length: 128 }),
  fileNameSnapshot: varchar("file_name_snapshot", { length: 255 }).notNull(),
  versionSnapshot: varchar("version_snapshot", { length: 64 }),
  customerSnapshot: varchar("customer_snapshot", { length: 120 }),
  modelSnapshot: varchar("model_snapshot", { length: 120 }),
  tubeCountSnapshot: varchar("tube_count_snapshot", { length: 120 }),
  featureSnapshots: jsonb("feature_snapshots").notNull().default('[]'),
  moduleSnapshots: jsonb("module_snapshots").notNull().default('[]'),
}, (table) => [
  uniqueIndex("download_user_request_unique").on(table.miaodaUserId, table.requestId),
  index("download_record_user_time_index").on(table.miaodaUserId, table.requestedAt),
  index("download_record_time_index").on(table.requestedAt),
  foreignKey({
    columns: [table.programId],
    foreignColumns: [program.id],
    name: "download_record_program_id_fkey",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.fileRevisionId],
    foreignColumns: [fileRevision.id],
    name: "download_record_file_revision_id_fkey",
  }).onDelete("restrict"),
]);

export const fileRevision = pgTable("file_revision", {
  id: varchar("id", { length: 64 }).primaryKey(),
  programId: varchar("program_id", { length: 64 }).notNull(),
  sha256: text("sha256").notNull(),
  sizeBytes: bigint("size_bytes", { mode: 'number' }).notNull(),
  storageBucketId: varchar("storage_bucket_id", { length: 255 }),
  storageFilePath: text("storage_file_path"),
  status: varchar("status", { length: 16 }).notNull(),
  fileNameSnapshot: varchar("file_name_snapshot", { length: 255 }).notNull(),
  sourceUpdatedAt: customTimestamptz("source_updated_at", { precision: 6 }).notNull(),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  verifiedAt: customTimestamptz("verified_at", { precision: 6 }),
}, (table) => [
  uniqueIndex("file_revision_content_unique").on(table.programId, table.sha256, table.sizeBytes),
  index("file_revision_program_status_index").on(table.programId, table.status),
  foreignKey({
    columns: [table.programId],
    foreignColumns: [program.id],
    name: "file_revision_program_id_fkey",
  }).onDelete("restrict"),
]);

export const programModule = pgTable("program_module", {
  programId: varchar("program_id", { length: 64 }).primaryKey(),
  termId: varchar("term_id", { length: 64 }).primaryKey(),
  nameSnapshot: varchar("name_snapshot", { length: 120 }).notNull(),
}, (table) => [
  foreignKey({
    columns: [table.programId],
    foreignColumns: [program.id],
    name: "program_module_program_id_fkey",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.termId],
    foreignColumns: [dictionaryTerm.id],
    name: "program_module_term_id_fkey",
  }),
]);

export const programFeature = pgTable("program_feature", {
  programId: varchar("program_id", { length: 64 }).primaryKey(),
  termId: varchar("term_id", { length: 64 }).primaryKey(),
  nameSnapshot: varchar("name_snapshot", { length: 120 }).notNull(),
}, (table) => [
  foreignKey({
    columns: [table.programId],
    foreignColumns: [program.id],
    name: "program_feature_program_id_fkey",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.termId],
    foreignColumns: [dictionaryTerm.id],
    name: "program_feature_term_id_fkey",
  }),
]);

export const programMetadata = pgTable("program_metadata", {
  programId: varchar("program_id", { length: 64 }).primaryKey(),
  customerId: varchar("customer_id", { length: 64 }).notNull(),
  customerName: varchar("customer_name", { length: 120 }).notNull(),
  modelId: varchar("model_id", { length: 64 }).notNull(),
  modelName: varchar("model_name", { length: 120 }).notNull(),
  tubeCountId: varchar("tube_count_id", { length: 64 }).notNull(),
  tubeCountName: varchar("tube_count_name", { length: 120 }).notNull(),
  version: varchar("version", { length: 64 }).notNull(),
}, (table) => [
  index("program_metadata_match_index").on(table.modelId, table.tubeCountId, table.customerId),
  foreignKey({
    columns: [table.programId],
    foreignColumns: [program.id],
    name: "program_metadata_program_id_fkey",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.customerId],
    foreignColumns: [dictionaryTerm.id],
    name: "program_metadata_customer_id_fkey",
  }),
  foreignKey({
    columns: [table.modelId],
    foreignColumns: [dictionaryTerm.id],
    name: "program_metadata_model_id_fkey",
  }),
  foreignKey({
    columns: [table.tubeCountId],
    foreignColumns: [dictionaryTerm.id],
    name: "program_metadata_tube_count_id_fkey",
  }),
]);

export const program = pgTable("program", {
  id: varchar("id", { length: 64 }).primaryKey(),
  sourcePath: text("source_path").notNull().unique(),
  currentFileName: varchar("current_file_name", { length: 255 }).notNull(),
  status: varchar("status", { length: 16 }).notNull(),
  parseStatus: varchar("parse_status", { length: 32 }).notNull(),
  currentRevisionId: varchar("current_revision_id", { length: 64 }),
  businessUpdatedAt: customTimestamptz("business_updated_at", { precision: 6 }).notNull(),
  syncedAt: customTimestamptz("synced_at", { precision: 6 }).notNull(),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: customTimestamptz("updated_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("program_source_path_key").on(table.sourcePath),
  index("program_match_index").on(table.status, table.parseStatus, table.businessUpdatedAt),
  foreignKey({
    columns: [table.currentRevisionId],
    foreignColumns: [fileRevision.id],
    name: "program_current_revision_fk",
  }).onDelete("restrict"),
]);

export const dictionaryTerm = pgTable("dictionary_term", {
  id: varchar("id", { length: 64 }).primaryKey(),
  kind: varchar("kind", { length: 32 }).notNull(),
  canonicalName: varchar("canonical_name", { length: 120 }).notNull(),
  aliases: jsonb("aliases").notNull().default('[]'),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: customTimestamptz("created_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: customTimestamptz("updated_at", { precision: 6 }).notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("dictionary_term_kind_name_unique").on(table.kind, table.canonicalName),
]);

// table aliases
export const dictionaryTermTable = dictionaryTerm;
export const downloadRecordTable = downloadRecord;
export const fileRevisionTable = fileRevision;
export const programTable = program;
export const programFeatureTable = programFeature;
export const programMetadataTable = programMetadata;
export const programModuleTable = programModule;
export const publishBatchTable = publishBatch;
export const publishItemTable = publishItem;
