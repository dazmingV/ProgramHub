import type { DownloadRecord, FileRevisionRecord, ProgramRecord } from '@program-hub/contracts';

import { DomainValidationError } from './errors.js';

export interface DownloadRequestIdentity {
  requestId: string;
  userId: string;
  serialNumber: string | undefined;
}

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || (codePoint >= 127 && codePoint <= 159));
  });
}

export function normalizeDownloadRequest(input: DownloadRequestIdentity): string | null {
  if (
    input.requestId.length === 0 ||
    input.requestId.length > 100 ||
    input.requestId.trim() !== input.requestId ||
    hasControlCharacter(input.requestId)
  ) {
    throw new DomainValidationError('invalid_request_id', '下载请求 ID 必须为 1～100 个无控制字符的字符。');
  }
  if (
    input.userId.length === 0 ||
    input.userId.length > 128 ||
    input.userId.trim() !== input.userId
  ) {
    throw new DomainValidationError('invalid_user_id', '用户 ID 必须为 1～128 个字符。');
  }
  const serialNumber = input.serialNumber?.trim() || null;
  if (serialNumber !== null && ([...serialNumber].length > 128 || hasControlCharacter(serialNumber))) {
    throw new DomainValidationError('invalid_serial_number', 'SN 不能超过 128 个 Unicode 字符或包含控制字符。');
  }
  return serialNumber;
}

export function assertCurrentRevisionDownloadable(
  program: ProgramRecord,
  revision: FileRevisionRecord,
): void {
  if (program.status !== 'active') {
    throw new DomainValidationError('program_inactive', '失效程序不能下载。');
  }
  if (program.parseStatus === 'naming_error') {
    throw new DomainValidationError('program_naming_error', '命名异常程序不能下载。');
  }
  if (revision.programId !== program.id || program.currentRevisionId !== revision.id) {
    throw new DomainValidationError('revision_not_current', '请求的文件修订不是程序当前修订。');
  }
  if (revision.status !== 'available' || revision.storageToken === null) {
    throw new DomainValidationError('revision_unavailable', '文件修订尚未完成完整性校验。');
  }
}

export function assertDownloadRetryMatches(
  existing: DownloadRecord,
  programId: string,
  fileRevisionId: string,
  serialNumber: string | null,
): void {
  if (
    existing.programId !== programId ||
    existing.fileRevisionId !== fileRevisionId ||
    existing.serialNumber !== serialNumber
  ) {
    throw new DomainValidationError('request_id_conflict', '同一下载请求 ID 不能绑定不同的程序、修订或 SN。');
  }
}
