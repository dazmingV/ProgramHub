import { randomUUID } from "node:crypto";

import type {
  DownloadRecord,
  FileRevisionRecord,
  ProgramMetadataRecord,
  ProgramRecord,
} from "@program-hub/contracts";

import { DomainValidationError } from "./errors.js";
import type { FileNameParseResult } from "./filename-parser.js";
import type { MatchCandidate } from "./matcher.js";
import type { SearchCandidate } from "./search.js";

type EntityKind = "program" | "revision" | "download";
type IdFactory = (kind: EntityKind) => string;

export interface CreateProgramInput {
  sourcePath: string;
  parseResult: FileNameParseResult;
  businessUpdatedAt: string;
  syncedAt: string;
}

export interface StageRevisionInput {
  programId: string;
  sha256: string;
  sizeBytes: number;
  sourceUpdatedAt: string;
  syncedAt: string;
}

export interface VerifyRevisionInput {
  revisionId: string;
  actualSha256: string;
  actualSizeBytes: number;
  storageToken: string;
  verifiedAt: string;
}

export interface RequestDownloadInput {
  requestId: string;
  feishuUserId: string;
  programId: string;
  fileRevisionId: string;
  requestedAt: string;
  serialNumber?: string;
}

export interface DownloadAuthorization {
  record: DownloadRecord;
  revision: FileRevisionRecord;
}

function assertIsoTimestamp(value: string, field: string): void {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value) || Number.isNaN(Date.parse(value))) {
    throw new DomainValidationError("invalid_timestamp", `${field} 必须是 UTC ISO 8601 时间。`);
  }
}

function assertSha256(value: string): void {
  if (!/^[a-f0-9]{64}$/u.test(value)) {
    throw new DomainValidationError("invalid_sha256", "SHA-256 必须是 64 位小写十六进制字符串。");
  }
}

function assertRelativeSourcePath(value: string): void {
  const hasControlCharacter = [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || (codePoint >= 127 && codePoint <= 159));
  });
  if (
    value.length === 0 ||
    value.length > 1024 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    hasControlCharacter ||
    value.split("/").some(
      (segment) =>
        segment.length === 0 ||
        segment === "." ||
        segment === ".." ||
        /[<>:"|?*]/u.test(segment) ||
        segment.endsWith(" ") ||
        segment.endsWith("."),
    )
  ) {
    throw new DomainValidationError("invalid_source_path", "来源路径必须是无越界片段的 POSIX 相对路径。");
  }
}

function cloneProgram(program: ProgramRecord): ProgramRecord {
  return { ...program };
}

function cloneRevision(revision: FileRevisionRecord): FileRevisionRecord {
  return { ...revision };
}

function cloneMetadata(metadata: ProgramMetadataRecord): ProgramMetadataRecord {
  return {
    ...metadata,
    featureIds: [...metadata.featureIds],
    featureNames: [...metadata.featureNames],
    moduleIds: [...metadata.moduleIds],
    moduleNames: [...metadata.moduleNames],
  };
}

function cloneDownloadRecord(record: DownloadRecord): DownloadRecord {
  return {
    ...record,
    featureSnapshots: [...record.featureSnapshots],
    moduleSnapshots: [...record.moduleSnapshots],
  };
}

export class ProgramCatalog {
  readonly #idFactory: IdFactory;
  readonly #programs = new Map<string, ProgramRecord>();
  readonly #revisions = new Map<string, FileRevisionRecord>();
  readonly #metadata = new Map<string, ProgramMetadataRecord>();
  readonly #downloads = new Map<string, DownloadRecord>();

  constructor(idFactory: IdFactory = () => randomUUID()) {
    this.#idFactory = idFactory;
  }

  createProgram(input: CreateProgramInput): ProgramRecord {
    const sourcePath = input.sourcePath.normalize("NFC");
    assertRelativeSourcePath(sourcePath);
    assertIsoTimestamp(input.businessUpdatedAt, "businessUpdatedAt");
    assertIsoTimestamp(input.syncedAt, "syncedAt");
    const id = this.#idFactory("program");
    if (this.#programs.has(id)) {
      throw new DomainValidationError("program_id_conflict", "程序 ID 已存在。");
    }
    if ([...this.#programs.values()].some((program) => program.sourcePath === sourcePath)) {
      throw new DomainValidationError("source_path_conflict", "来源路径已关联其他程序。");
    }
    const program: ProgramRecord = {
      id,
      sourcePath,
      currentFileName: input.parseResult.fileName,
      status: "active",
      parseStatus: input.parseResult.status,
      currentRevisionId: null,
      businessUpdatedAt: input.businessUpdatedAt,
      syncedAt: input.syncedAt,
    };
    this.#programs.set(id, program);
    if (input.parseResult.status === "structured") {
      this.#metadata.set(id, { programId: id, ...input.parseResult.metadata });
    }
    return cloneProgram(program);
  }

  updateProgramIdentity(programId: string, input: CreateProgramInput): ProgramRecord {
    const program = this.#requiredProgram(programId);
    const sourcePath = input.sourcePath.normalize("NFC");
    assertRelativeSourcePath(sourcePath);
    assertIsoTimestamp(input.businessUpdatedAt, "businessUpdatedAt");
    assertIsoTimestamp(input.syncedAt, "syncedAt");
    if (
      [...this.#programs.values()].some(
        (candidate) => candidate.id !== programId && candidate.sourcePath === sourcePath,
      )
    ) {
      throw new DomainValidationError("source_path_conflict", "来源路径已关联其他程序。");
    }
    program.sourcePath = sourcePath;
    program.currentFileName = input.parseResult.fileName;
    program.parseStatus = input.parseResult.status;
    program.businessUpdatedAt = input.businessUpdatedAt;
    program.syncedAt = input.syncedAt;
    if (input.parseResult.status === "structured") {
      this.#metadata.set(programId, { programId, ...input.parseResult.metadata });
    } else {
      this.#metadata.delete(programId);
    }
    return cloneProgram(program);
  }

  stageRevision(input: StageRevisionInput): { revision: FileRevisionRecord; created: boolean } {
    const program = this.#requiredProgram(input.programId);
    assertSha256(input.sha256);
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new DomainValidationError("invalid_file_size", "文件大小必须是正的安全整数。");
    }
    assertIsoTimestamp(input.sourceUpdatedAt, "sourceUpdatedAt");
    assertIsoTimestamp(input.syncedAt, "syncedAt");

    const existing = [...this.#revisions.values()].find(
      (revision) =>
        revision.programId === input.programId &&
        revision.sha256 === input.sha256 &&
        revision.sizeBytes === input.sizeBytes &&
        (revision.status === "staged" || program.currentRevisionId === revision.id),
    );
    program.syncedAt = input.syncedAt;
    if (existing !== undefined) return { revision: cloneRevision(existing), created: false };

    const revision: FileRevisionRecord = {
      id: this.#idFactory("revision"),
      programId: input.programId,
      sha256: input.sha256,
      sizeBytes: input.sizeBytes,
      storageToken: null,
      status: "staged",
      fileNameSnapshot: program.currentFileName,
      sourceUpdatedAt: input.sourceUpdatedAt,
      createdAt: input.syncedAt,
      verifiedAt: null,
    };
    this.#revisions.set(revision.id, revision);
    return { revision: cloneRevision(revision), created: true };
  }

  verifyRevision(input: VerifyRevisionInput): FileRevisionRecord {
    const revision = this.#requiredRevision(input.revisionId);
    const program = this.#requiredProgram(revision.programId);
    assertSha256(input.actualSha256);
    if (!Number.isSafeInteger(input.actualSizeBytes) || input.actualSizeBytes <= 0) {
      throw new DomainValidationError("invalid_file_size", "实际文件大小必须是正的安全整数。");
    }
    if (input.storageToken.trim().length === 0) {
      throw new DomainValidationError("invalid_storage_token", "存储令牌不能为空。");
    }
    assertIsoTimestamp(input.verifiedAt, "verifiedAt");
    if (revision.status !== "staged") {
      throw new DomainValidationError("revision_not_staged", "只有待校验修订可以执行完整性校验。");
    }

    revision.verifiedAt = input.verifiedAt;
    if (revision.sha256 !== input.actualSha256 || revision.sizeBytes !== input.actualSizeBytes) {
      revision.status = "rejected";
      revision.storageToken = null;
      return cloneRevision(revision);
    }
    if (program.parseStatus === "naming_error") {
      revision.status = "rejected";
      revision.storageToken = null;
      return cloneRevision(revision);
    }

    revision.status = "available";
    revision.storageToken = input.storageToken;
    program.currentRevisionId = revision.id;
    program.businessUpdatedAt = revision.sourceUpdatedAt;
    return cloneRevision(revision);
  }

  deactivateProgram(programId: string, syncedAt: string): ProgramRecord {
    const program = this.#requiredProgram(programId);
    assertIsoTimestamp(syncedAt, "syncedAt");
    program.status = "inactive";
    program.syncedAt = syncedAt;
    return cloneProgram(program);
  }

  requestDownload(input: RequestDownloadInput): DownloadAuthorization {
    const requestIdHasControlCharacter = [...input.requestId].some((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint !== undefined && (codePoint <= 31 || (codePoint >= 127 && codePoint <= 159));
    });
    if (
      input.requestId.length === 0 ||
      input.requestId.length > 100 ||
      input.requestId.trim() !== input.requestId ||
      requestIdHasControlCharacter
    ) {
      throw new DomainValidationError("invalid_request_id", "下载请求 ID 必须为 1～100 个无控制字符的字符。");
    }
    if (
      input.feishuUserId.length === 0 ||
      input.feishuUserId.length > 128 ||
      input.feishuUserId.trim() !== input.feishuUserId
    ) {
      throw new DomainValidationError("invalid_user_id", "用户 ID 必须为 1～128 个字符。");
    }
    assertIsoTimestamp(input.requestedAt, "requestedAt");
    const serialNumber = input.serialNumber?.trim() || null;
    const serialNumberHasControlCharacter = serialNumber !== null && [...serialNumber].some((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint !== undefined && (codePoint <= 31 || (codePoint >= 127 && codePoint <= 159));
    });
    if (serialNumber !== null && ([...serialNumber].length > 128 || serialNumberHasControlCharacter)) {
      throw new DomainValidationError("invalid_serial_number", "SN 不能超过 128 个 Unicode 字符或包含控制字符。");
    }

    const idempotencyKey = `${input.feishuUserId}\u0000${input.requestId}`;
    const existing = this.#downloads.get(idempotencyKey);
    if (existing !== undefined) {
      if (
        existing.programId !== input.programId ||
        existing.fileRevisionId !== input.fileRevisionId ||
        existing.serialNumber !== serialNumber
      ) {
        throw new DomainValidationError("request_id_conflict", "同一下载请求 ID 不能绑定不同的程序、修订或 SN。");
      }
      return {
        record: cloneDownloadRecord(existing),
        revision: cloneRevision(this.#requiredRevision(existing.fileRevisionId)),
      };
    }

    const program = this.#requiredProgram(input.programId);
    const revision = this.#requiredRevision(input.fileRevisionId);
    if (program.status !== "active") {
      throw new DomainValidationError("program_inactive", "失效程序不能下载。");
    }
    if (program.parseStatus === "naming_error") {
      throw new DomainValidationError("program_naming_error", "命名异常程序不能下载。");
    }
    if (revision.programId !== program.id || program.currentRevisionId !== revision.id) {
      throw new DomainValidationError("revision_not_current", "请求的文件修订不是程序当前修订。");
    }
    if (revision.status !== "available" || revision.storageToken === null) {
      throw new DomainValidationError("revision_unavailable", "文件修订尚未完成完整性校验。");
    }

    const metadata = this.#metadata.get(program.id);
    const record: DownloadRecord = {
      id: this.#idFactory("download"),
      requestId: input.requestId,
      event: "download_requested",
      feishuUserId: input.feishuUserId,
      programId: program.id,
      fileRevisionId: revision.id,
      requestedAt: input.requestedAt,
      serialNumber,
      fileNameSnapshot: program.currentFileName,
      versionSnapshot: metadata?.version ?? null,
      customerSnapshot: metadata?.customerName ?? null,
      modelSnapshot: metadata?.modelName ?? null,
      tubeCountSnapshot: metadata?.tubeCountName ?? null,
      featureSnapshots: metadata === undefined ? [] : [...metadata.featureNames],
      moduleSnapshots: metadata === undefined ? [] : [...metadata.moduleNames],
    };
    this.#downloads.set(idempotencyKey, record);
    return { record: cloneDownloadRecord(record), revision: cloneRevision(revision) };
  }

  getProgram(programId: string): ProgramRecord {
    return cloneProgram(this.#requiredProgram(programId));
  }

  getRevision(revisionId: string): FileRevisionRecord {
    return cloneRevision(this.#requiredRevision(revisionId));
  }

  getMetadata(programId: string): ProgramMetadataRecord | null {
    const metadata = this.#metadata.get(programId);
    return metadata === undefined ? null : cloneMetadata(metadata);
  }

  getMatchCandidates(): MatchCandidate[] {
    const candidates: MatchCandidate[] = [];
    for (const program of this.#programs.values()) {
      if (program.currentRevisionId === null) continue;
      const revision = this.#revisions.get(program.currentRevisionId);
      const metadata = this.#metadata.get(program.id);
      if (revision === undefined || metadata === undefined) continue;
      candidates.push({
        program: cloneProgram(program),
        revision: cloneRevision(revision),
        metadata: cloneMetadata(metadata),
      });
    }
    return candidates;
  }

  getSearchCandidates(): SearchCandidate[] {
    const candidates: SearchCandidate[] = [];
    for (const program of this.#programs.values()) {
      if (program.currentRevisionId === null) continue;
      const revision = this.#revisions.get(program.currentRevisionId);
      if (revision === undefined) continue;
      const metadata = this.#metadata.get(program.id);
      candidates.push({
        program: cloneProgram(program),
        revision: cloneRevision(revision),
        metadata: metadata === undefined ? null : cloneMetadata(metadata),
      });
    }
    return candidates;
  }

  #requiredProgram(programId: string): ProgramRecord {
    const program = this.#programs.get(programId);
    if (program === undefined) throw new DomainValidationError("program_not_found", "程序不存在。");
    return program;
  }

  #requiredRevision(revisionId: string): FileRevisionRecord {
    const revision = this.#revisions.get(revisionId);
    if (revision === undefined) throw new DomainValidationError("revision_not_found", "文件修订不存在。");
    return revision;
  }
}
