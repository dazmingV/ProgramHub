import { createHash } from "node:crypto";

export const PUBLISH_MANIFEST_VERSION = 1 as const;

/** 递归按键名排序的稳定 JSON，用于发布清单哈希。 */
export const canonicalizeJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const pairs = keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`);
  return `{${pairs.join(",")}}`;
};

/** 清单哈希覆盖内容字段，不含 generatedAt，保证同一内容重复提交幂等。 */
export const computePublishManifestHash = (content: {
  repositoryRelativePath: string;
  svnRevision: string;
  previousManifestHash: string | null;
  files: ReadonlyArray<Pick<PublishManifestFileV1, "path" | "sizeBytes" | "sha256" | "sourceTime" | "parseStatus">>;
}): string => {
  const sortedFiles = [...content.files].sort((left, right) => left.path.localeCompare(right.path));
  return createHash("sha256")
    .update(
      canonicalizeJson({
        repositoryRelativePath: content.repositoryRelativePath,
        svnRevision: content.svnRevision,
        previousManifestHash: content.previousManifestHash,
        files: sortedFiles,
      }),
    )
    .digest("hex");
};

export const CAPACITY_POLICY = {
  warningRatio: 0.7,
  stopRatio: 0.85,
  baselineTotalBytes: 500 * 1_000_000,
  baselineLargestFileBytes: 15 * 1_000_000,
} as const;

export type DictionaryTermKind = "customer" | "model" | "tube_count" | "feature" | "module";
export type ProgramStatus = "active" | "inactive";
export type FileRevisionStatus = "staged" | "available" | "rejected";
export type ParseStatus = "structured" | "legacy_unstructured" | "naming_error";
export type PublishBatchStatus = "draft" | "uploading" | "committed" | "failed";
export type PublishAction = "add" | "replace" | "rename" | "remove";

export interface DictionaryTermRecord {
  id: string;
  kind: DictionaryTermKind;
  canonicalName: string;
  aliases: readonly string[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProgramRecord {
  id: string;
  sourcePath: string;
  currentFileName: string;
  status: ProgramStatus;
  parseStatus: ParseStatus;
  currentRevisionId: string | null;
  businessUpdatedAt: string;
  syncedAt: string;
}

export interface FileRevisionRecord {
  id: string;
  programId: string;
  sha256: string;
  sizeBytes: number;
  storageToken: string | null;
  status: FileRevisionStatus;
  fileNameSnapshot: string;
  sourceUpdatedAt: string;
  createdAt: string;
  verifiedAt: string | null;
}

export interface ParsedProgramMetadata {
  customerId: string;
  customerName: string;
  modelId: string;
  modelName: string;
  tubeCountId: string;
  tubeCountName: string;
  featureIds: readonly string[];
  featureNames: readonly string[];
  moduleIds: readonly string[];
  moduleNames: readonly string[];
  version: string;
}

export interface ProgramMetadataRecord extends ParsedProgramMetadata {
  programId: string;
}

export interface PublishManifestFileV1 {
  path: string;
  sizeBytes: number;
  sha256: string;
  sourceTime: string;
  parseStatus: ParseStatus;
}

export interface PublishManifestV1 {
  version: typeof PUBLISH_MANIFEST_VERSION;
  repositoryId: string;
  repositoryRelativePath: string;
  svnRevision: string;
  generatedAt: string;
  previousManifestHash: string | null;
  files: readonly PublishManifestFileV1[];
}

export interface PublishBatchRecord {
  id: string;
  publisherId: string;
  repositoryId: string;
  svnRevision: string;
  manifestHash: string;
  status: PublishBatchStatus;
  committedAt: string | null;
}

export interface PublishItemRecord {
  id: string;
  batchId: string;
  path: string;
  action: PublishAction;
  fileRevisionId: string | null;
  parseStatus: ParseStatus;
  errorCode: string | null;
}

export interface DownloadRecord {
  id: string;
  requestId: string;
  event: "download_requested";
  feishuUserId: string;
  programId: string;
  fileRevisionId: string;
  requestedAt: string;
  serialNumber: string | null;
  fileNameSnapshot: string;
  versionSnapshot: string | null;
  customerSnapshot: string | null;
  modelSnapshot: string | null;
  tubeCountSnapshot: string | null;
  featureSnapshots: readonly string[];
  moduleSnapshots: readonly string[];
}
