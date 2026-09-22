import assert from "node:assert/strict";
import test from "node:test";

import {
  DomainValidationError,
  ProgramCatalog,
  parseProgramFileName,
} from "../src/index.js";
import { createIdFactory, dictionary } from "./fixtures.js";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const FILE_V1 = "通用__Easy521__ASH-3T-4T__伺服摆布+机械零位__雷赛伺服__V1.0.0.zip";
const FILE_V2 = "通用__Easy521__ASH-3T-4T__伺服摆布+机械零位__雷赛伺服__V2.0.0.zip";

function parse(fileName: string, historicalBaseline = false) {
  return parseProgramFileName({ fileName, dictionary, historicalBaseline });
}

function availableProgram() {
  const catalog = new ProgramCatalog(createIdFactory());
  const program = catalog.createProgram({
    sourcePath: `programs/${FILE_V1}`,
    parseResult: parse(FILE_V1),
    businessUpdatedAt: "2026-01-01T00:00:00Z",
    syncedAt: "2026-01-02T00:00:00Z",
  });
  const staged = catalog.stageRevision({
    programId: program.id,
    sha256: HASH_A,
    sizeBytes: 100,
    sourceUpdatedAt: "2026-01-01T00:00:00Z",
    syncedAt: "2026-01-02T00:00:00Z",
  });
  const revision = catalog.verifyRevision({
    revisionId: staged.revision.id,
    actualSha256: HASH_A,
    actualSizeBytes: 100,
    storageToken: "storage-a",
    verifiedAt: "2026-01-02T00:01:00Z",
  });
  return { catalog, program: catalog.getProgram(program.id), revision };
}

test("keeps program identity across a proven structured rename", () => {
  const { catalog, program } = availableProgram();
  const renamed = catalog.updateProgramIdentity(program.id, {
    sourcePath: `renamed/${FILE_V2}`,
    parseResult: parse(FILE_V2),
    businessUpdatedAt: "2026-02-01T00:00:00Z",
    syncedAt: "2026-02-02T00:00:00Z",
  });
  assert.equal(renamed.id, program.id);
  assert.equal(renamed.currentFileName, FILE_V2);
  assert.equal(catalog.getMetadata(program.id)?.version, "V2.0.0");
});

test("keeps the original download snapshot after a program rename", () => {
  const { catalog, program, revision } = availableProgram();
  const beforeRename = catalog.requestDownload({
    requestId: "request-before-rename",
    feishuUserId: "user-1",
    programId: program.id,
    fileRevisionId: revision.id,
    requestedAt: "2026-01-02T00:02:00Z",
  });
  catalog.updateProgramIdentity(program.id, {
    sourcePath: `renamed/${FILE_V2}`,
    parseResult: parse(FILE_V2),
    businessUpdatedAt: "2026-02-01T00:00:00Z",
    syncedAt: "2026-02-02T00:00:00Z",
  });
  const afterRename = catalog.requestDownload({
    requestId: "request-after-rename",
    feishuUserId: "user-1",
    programId: program.id,
    fileRevisionId: revision.id,
    requestedAt: "2026-02-02T00:02:00Z",
  });
  assert.equal(beforeRename.record.fileNameSnapshot, FILE_V1);
  assert.equal(beforeRename.record.versionSnapshot, "V1.0.0");
  assert.equal(afterRename.record.fileNameSnapshot, FILE_V2);
  assert.equal(afterRename.record.versionSnapshot, "V2.0.0");
});

test("reuses the same content revision on sync retry without refreshing business time", () => {
  const { catalog, program, revision } = availableProgram();
  const retried = catalog.stageRevision({
    programId: program.id,
    sha256: HASH_A,
    sizeBytes: 100,
    sourceUpdatedAt: "2026-01-01T00:00:00Z",
    syncedAt: "2026-03-01T00:00:00Z",
  });
  assert.equal(retried.created, false);
  assert.equal(retried.revision.id, revision.id);
  assert.equal(catalog.getProgram(program.id).businessUpdatedAt, "2026-01-01T00:00:00Z");
  assert.equal(catalog.getProgram(program.id).syncedAt, "2026-03-01T00:00:00Z");
});

test("rejects download before integrity verification and after size or hash mismatch", () => {
  const catalog = new ProgramCatalog(createIdFactory());
  const program = catalog.createProgram({
    sourcePath: `programs/${FILE_V1}`,
    parseResult: parse(FILE_V1),
    businessUpdatedAt: "2026-01-01T00:00:00Z",
    syncedAt: "2026-01-02T00:00:00Z",
  });
  const staged = catalog.stageRevision({
    programId: program.id,
    sha256: HASH_A,
    sizeBytes: 100,
    sourceUpdatedAt: "2026-01-01T00:00:00Z",
    syncedAt: "2026-01-02T00:00:00Z",
  });
  assert.throws(
    () => catalog.requestDownload({
      requestId: "request-1",
      feishuUserId: "user-1",
      programId: program.id,
      fileRevisionId: staged.revision.id,
      requestedAt: "2026-01-02T00:02:00Z",
    }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "revision_not_current",
  );
  const rejected = catalog.verifyRevision({
    revisionId: staged.revision.id,
    actualSha256: HASH_B,
    actualSizeBytes: 101,
    storageToken: "bad-upload",
    verifiedAt: "2026-01-02T00:03:00Z",
  });
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.storageToken, null);
  assert.equal(catalog.getProgram(program.id).currentRevisionId, null);
});

test("creates a new revision for changed content while preserving old download snapshots", () => {
  const { catalog, program, revision } = availableProgram();
  const first = catalog.requestDownload({
    requestId: "request-1",
    feishuUserId: "user-1",
    programId: program.id,
    fileRevisionId: revision.id,
    requestedAt: "2026-01-02T00:02:00Z",
    serialNumber: "  SN-001  ",
  });
  assert.equal(first.record.event, "download_requested");
  assert.equal(first.record.serialNumber, "SN-001");
  assert.equal(first.record.fileNameSnapshot, FILE_V1);

  const staged = catalog.stageRevision({
    programId: program.id,
    sha256: HASH_B,
    sizeBytes: 120,
    sourceUpdatedAt: "2026-02-01T00:00:00Z",
    syncedAt: "2026-02-02T00:00:00Z",
  });
  const secondRevision = catalog.verifyRevision({
    revisionId: staged.revision.id,
    actualSha256: HASH_B,
    actualSizeBytes: 120,
    storageToken: "storage-b",
    verifiedAt: "2026-02-02T00:01:00Z",
  });
  assert.notEqual(secondRevision.id, revision.id);
  assert.equal(catalog.getProgram(program.id).currentRevisionId, secondRevision.id);
  assert.equal(first.record.fileRevisionId, revision.id);
  assert.equal(first.record.fileNameSnapshot, FILE_V1);
});

test("creates another revision when content returns to an older hash", () => {
  const { catalog, program, revision: firstRevision } = availableProgram();
  const secondStaged = catalog.stageRevision({
    programId: program.id,
    sha256: HASH_B,
    sizeBytes: 120,
    sourceUpdatedAt: "2026-02-01T00:00:00Z",
    syncedAt: "2026-02-02T00:00:00Z",
  });
  catalog.verifyRevision({
    revisionId: secondStaged.revision.id,
    actualSha256: HASH_B,
    actualSizeBytes: 120,
    storageToken: "storage-b",
    verifiedAt: "2026-02-02T00:01:00Z",
  });

  const reverted = catalog.stageRevision({
    programId: program.id,
    sha256: HASH_A,
    sizeBytes: 100,
    sourceUpdatedAt: "2026-03-01T00:00:00Z",
    syncedAt: "2026-03-02T00:00:00Z",
  });
  assert.equal(reverted.created, true);
  assert.notEqual(reverted.revision.id, firstRevision.id);
  const revertedAvailable = catalog.verifyRevision({
    revisionId: reverted.revision.id,
    actualSha256: HASH_A,
    actualSizeBytes: 100,
    storageToken: "storage-a-reverted",
    verifiedAt: "2026-03-02T00:01:00Z",
  });
  assert.equal(catalog.getProgram(program.id).currentRevisionId, revertedAvailable.id);
  assert.equal(catalog.getProgram(program.id).businessUpdatedAt, "2026-03-01T00:00:00Z");
});

test("records downloads with and without SN and makes request retries idempotent", () => {
  const { catalog, program, revision } = availableProgram();
  const input = {
    requestId: "request-1",
    feishuUserId: "user-1",
    programId: program.id,
    fileRevisionId: revision.id,
    requestedAt: "2026-01-02T00:02:00Z",
  } as const;
  const first = catalog.requestDownload(input);
  const retry = catalog.requestDownload({ ...input, requestedAt: "2026-01-02T00:03:00Z" });
  assert.equal(first.record.id, retry.record.id);
  assert.equal(first.record.serialNumber, null);
  assert.equal(retry.record.requestedAt, "2026-01-02T00:02:00Z");

  const withSn = catalog.requestDownload({ ...input, requestId: "request-2", serialNumber: "SN-002" });
  assert.equal(withSn.record.serialNumber, "SN-002");
  assert.throws(
    () => catalog.requestDownload({ ...input, serialNumber: "SN-CONFLICT" }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "request_id_conflict",
  );
});

test("preserves an id when a legacy program is renamed into the structured system", () => {
  const catalog = new ProgramCatalog(createIdFactory());
  const legacy = catalog.createProgram({
    sourcePath: "programs/(Easy521)_ASH-3T-4T.zip",
    parseResult: parse("(Easy521)_ASH-3T-4T.zip", true),
    businessUpdatedAt: "2025-01-01T00:00:00Z",
    syncedAt: "2026-01-01T00:00:00Z",
  });
  const staged = catalog.stageRevision({
    programId: legacy.id,
    sha256: HASH_C,
    sizeBytes: 80,
    sourceUpdatedAt: "2025-01-01T00:00:00Z",
    syncedAt: "2026-01-01T00:00:00Z",
  });
  catalog.verifyRevision({
    revisionId: staged.revision.id,
    actualSha256: HASH_C,
    actualSizeBytes: 80,
    storageToken: "legacy-storage",
    verifiedAt: "2026-01-01T00:01:00Z",
  });
  assert.equal(catalog.getMatchCandidates().length, 0);

  const structured = catalog.updateProgramIdentity(legacy.id, {
    sourcePath: `programs/${FILE_V1}`,
    parseResult: parse(FILE_V1),
    businessUpdatedAt: "2026-02-01T00:00:00Z",
    syncedAt: "2026-02-01T00:01:00Z",
  });
  assert.equal(structured.id, legacy.id);
  assert.equal(catalog.getMatchCandidates().length, 1);
});

test("never makes a post-baseline naming error downloadable", () => {
  const catalog = new ProgramCatalog(createIdFactory());
  const program = catalog.createProgram({
    sourcePath: "programs/(Easy521)_ASH-3T-4T.zip",
    parseResult: parse("(Easy521)_ASH-3T-4T.zip", false),
    businessUpdatedAt: "2026-01-01T00:00:00Z",
    syncedAt: "2026-01-01T00:00:00Z",
  });
  const staged = catalog.stageRevision({
    programId: program.id,
    sha256: HASH_A,
    sizeBytes: 100,
    sourceUpdatedAt: "2026-01-01T00:00:00Z",
    syncedAt: "2026-01-01T00:00:00Z",
  });
  const revision = catalog.verifyRevision({
    revisionId: staged.revision.id,
    actualSha256: HASH_A,
    actualSizeBytes: 100,
    storageToken: "storage",
    verifiedAt: "2026-01-01T00:01:00Z",
  });
  assert.equal(revision.status, "rejected");
  assert.equal(catalog.getProgram(program.id).currentRevisionId, null);
});

test("blocks inactive programs, stale revisions, invalid paths and overlong SN values", () => {
  const { catalog, program, revision } = availableProgram();
  assert.throws(
    () => catalog.createProgram({
      sourcePath: `../${FILE_V1}`,
      parseResult: parse(FILE_V1),
      businessUpdatedAt: "2026-01-01T00:00:00Z",
      syncedAt: "2026-01-01T00:00:00Z",
    }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "invalid_source_path",
  );
  assert.throws(
    () => catalog.createProgram({
      sourcePath: `programs/${FILE_V1}`,
      parseResult: parse(FILE_V1),
      businessUpdatedAt: "2026-01-01T00:00:00Z",
      syncedAt: "2026-01-01T00:00:00Z",
    }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "source_path_conflict",
  );
  assert.throws(
    () => catalog.requestDownload({
      requestId: "request-long-sn",
      feishuUserId: "user-1",
      programId: program.id,
      fileRevisionId: revision.id,
      requestedAt: "2026-01-02T00:02:00Z",
      serialNumber: "序".repeat(129),
    }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "invalid_serial_number",
  );

  catalog.deactivateProgram(program.id, "2026-03-01T00:00:00Z");
  assert.throws(
    () => catalog.requestDownload({
      requestId: "request-inactive",
      feishuUserId: "user-1",
      programId: program.id,
      fileRevisionId: revision.id,
      requestedAt: "2026-03-01T00:01:00Z",
    }),
    (error: unknown) => error instanceof DomainValidationError && error.code === "program_inactive",
  );
});
