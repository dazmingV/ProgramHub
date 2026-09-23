import assert from 'node:assert/strict';
import test from 'node:test';

import type { DownloadRecord, FileRevisionRecord, ProgramRecord } from '@program-hub/contracts';
import {
  assertCurrentRevisionDownloadable,
  assertDownloadRetryMatches,
  DomainValidationError,
  normalizeDownloadRequest,
} from '../src/index.js';

const program: ProgramRecord = {
  id: 'program-1',
  sourcePath: 'customer/program.zip',
  currentFileName: 'program.zip',
  status: 'active',
  parseStatus: 'structured',
  currentRevisionId: 'revision-1',
  businessUpdatedAt: '2026-09-23T00:00:00.000Z',
  syncedAt: '2026-09-23T00:00:00.000Z',
};

const revision: FileRevisionRecord = {
  id: 'revision-1',
  programId: 'program-1',
  sha256: 'a'.repeat(64),
  sizeBytes: 211,
  storageToken: 'bucket:path',
  status: 'available',
  fileNameSnapshot: 'program.zip',
  sourceUpdatedAt: '2026-09-23T00:00:00.000Z',
  createdAt: '2026-09-23T00:00:00.000Z',
  verifiedAt: '2026-09-23T00:00:00.000Z',
};

const record: DownloadRecord = {
  id: 'download-1',
  requestId: 'request-1',
  event: 'download_requested',
  feishuUserId: '1000000000000000001',
  programId: 'program-1',
  fileRevisionId: 'revision-1',
  requestedAt: '2026-09-23T00:00:00.000Z',
  serialNumber: 'SN-001',
  fileNameSnapshot: 'program.zip',
  versionSnapshot: 'V1.0.0',
  customerSnapshot: '通用',
  modelSnapshot: 'Easy521',
  tubeCountSnapshot: 'ASH-3T-4T',
  featureSnapshots: [],
  moduleSnapshots: [],
};

test('normalizes optional SN without converting the user ID', () => {
  assert.equal(normalizeDownloadRequest({ requestId: 'request-1', userId: record.feishuUserId, serialNumber: '  SN-001  ' }), 'SN-001');
  assert.equal(normalizeDownloadRequest({ requestId: 'request-2', userId: record.feishuUserId, serialNumber: '  ' }), null);
});

test('rejects control characters and unsafe request identity values', () => {
  assert.throws(
    () => normalizeDownloadRequest({ requestId: 'bad\nrequest', userId: record.feishuUserId, serialNumber: undefined }),
    (error: unknown) => error instanceof DomainValidationError && error.code === 'invalid_request_id',
  );
  assert.throws(
    () => normalizeDownloadRequest({ requestId: 'request-1', userId: '', serialNumber: undefined }),
    (error: unknown) => error instanceof DomainValidationError && error.code === 'invalid_user_id',
  );
});

test('authorizes only the active current available revision with storage', () => {
  assert.doesNotThrow(() => assertCurrentRevisionDownloadable(program, revision));
  assert.throws(
    () => assertCurrentRevisionDownloadable({ ...program, currentRevisionId: 'other' }, revision),
    (error: unknown) => error instanceof DomainValidationError && error.code === 'revision_not_current',
  );
  assert.throws(
    () => assertCurrentRevisionDownloadable(program, { ...revision, storageToken: null }),
    (error: unknown) => error instanceof DomainValidationError && error.code === 'revision_unavailable',
  );
});

test('accepts identical retries and rejects request ID rebinding', () => {
  assert.doesNotThrow(() => assertDownloadRetryMatches(record, 'program-1', 'revision-1', 'SN-001'));
  assert.throws(
    () => assertDownloadRetryMatches(record, 'program-1', 'revision-1', 'SN-002'),
    (error: unknown) => error instanceof DomainValidationError && error.code === 'request_id_conflict',
  );
});
