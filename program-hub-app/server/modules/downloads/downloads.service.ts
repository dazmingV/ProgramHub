import { randomUUID } from 'node:crypto';

import { ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  DRIZZLE_DATABASE,
  FileService,
  type PostgresJsDatabase,
} from '@lark-apaas/fullstack-nestjs-core';
import type { DownloadRecord } from '@program-hub/contracts';
import {
  assertCurrentRevisionDownloadable,
  assertDownloadRetryMatches,
  DomainValidationError,
  normalizeDownloadRequest,
} from '@program-hub/core';
import { and, desc, eq } from 'drizzle-orm';

import { downloadRecord } from '@server/database/schema';
import { BusinessException } from '@server/common/interfaces/exception.interface';
import { ResponseCode } from '@server/common/constants/api_response_code';
import type {
  DownloadRecordView,
  RequestDownloadRequest,
  RequestDownloadResponse,
} from '@shared/api.interface';
import { ProgramsService } from '../programs/programs.service';
import { isUniqueConstraintError } from './db-error';

const DOWNLOAD_URL_TTL_SECONDS = 60;

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
}

function toView(row: typeof downloadRecord.$inferSelect): DownloadRecordView {
  return {
    id: row.id,
    requestId: row.requestId,
    miaodaUserId: row.miaodaUserId,
    programId: row.programId,
    fileRevisionId: row.fileRevisionId,
    requestedAt: row.requestedAt.toISOString(),
    serialNumber: row.serialNumber,
    fileName: row.fileNameSnapshot,
    version: row.versionSnapshot,
    customer: row.customerSnapshot,
    model: row.modelSnapshot,
    tubeCount: row.tubeCountSnapshot,
    features: asStringArray(row.featureSnapshots),
    modules: asStringArray(row.moduleSnapshots),
  };
}

function toContract(row: typeof downloadRecord.$inferSelect): DownloadRecord {
  return {
    id: row.id,
    requestId: row.requestId,
    event: 'download_requested',
    feishuUserId: row.miaodaUserId,
    programId: row.programId,
    fileRevisionId: row.fileRevisionId,
    requestedAt: row.requestedAt.toISOString(),
    serialNumber: row.serialNumber,
    fileNameSnapshot: row.fileNameSnapshot,
    versionSnapshot: row.versionSnapshot,
    customerSnapshot: row.customerSnapshot,
    modelSnapshot: row.modelSnapshot,
    tubeCountSnapshot: row.tubeCountSnapshot,
    featureSnapshots: asStringArray(row.featureSnapshots),
    moduleSnapshots: asStringArray(row.moduleSnapshots),
  };
}

function translateDomainError(error: unknown): never {
  if (error instanceof DomainValidationError) {
    const code = error.code === 'request_id_conflict' ? ResponseCode.CONFLICT : ResponseCode.VALIDATION_ERROR;
    throw new BusinessException(code, error.message);
  }
  throw error;
}

@Injectable()
export class DownloadsService {
  constructor(
    @Inject(DRIZZLE_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly fileService: FileService,
    private readonly programsService: ProgramsService,
  ) {}

  async request(
    userId: string,
    programId: string,
    input: RequestDownloadRequest,
  ): Promise<RequestDownloadResponse> {
    try {
      if (
        input === null ||
        typeof input !== 'object' ||
        typeof input.requestId !== 'string' ||
        typeof input.fileRevisionId !== 'string' ||
        (input.serialNumber !== undefined && typeof input.serialNumber !== 'string')
      ) {
        throw new BusinessException(ResponseCode.VALIDATION_ERROR, '下载请求格式无效');
      }
      const serialNumber = normalizeDownloadRequest({
        requestId: input.requestId,
        userId,
        serialNumber: input.serialNumber,
      });
      const existing = await this.findByRequest(userId, input.requestId);
      if (existing !== undefined) {
        assertDownloadRetryMatches(toContract(existing), programId, input.fileRevisionId, serialNumber);
        return this.issue(existing);
      }

      const candidate = await this.programsService.getDownloadCandidate(programId, input.fileRevisionId);
      assertCurrentRevisionDownloadable(candidate.program, candidate.revision);
      if (candidate.storageBucketId === null || candidate.storageFilePath === null) {
        throw new BusinessException(ResponseCode.BUSINESS_ERROR, '文件修订没有可用存储对象');
      }
      let created: typeof downloadRecord.$inferSelect | undefined;
      try {
        [created] = await this.db
          .insert(downloadRecord)
          .values({
            id: randomUUID(),
            requestId: input.requestId,
            miaodaUserId: userId,
            programId,
            fileRevisionId: input.fileRevisionId,
            serialNumber,
            fileNameSnapshot: candidate.program.currentFileName,
            versionSnapshot: candidate.metadata?.version ?? null,
            customerSnapshot: candidate.metadata?.customerName ?? null,
            modelSnapshot: candidate.metadata?.modelName ?? null,
            tubeCountSnapshot: candidate.metadata?.tubeCountName ?? null,
            featureSnapshots: candidate.metadata === null ? [] : [...candidate.metadata.featureNames],
            moduleSnapshots: candidate.metadata === null ? [] : [...candidate.metadata.moduleNames],
          })
          .returning();
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        const raced = await this.findByRequest(userId, input.requestId);
        if (raced === undefined) throw error;
        assertDownloadRetryMatches(toContract(raced), programId, input.fileRevisionId, serialNumber);
        return this.issue(raced);
      }
      if (created === undefined) throw new BusinessException(ResponseCode.INTERNAL_ERROR, '创建下载记录失败');
      return this.issue(created, candidate.storageBucketId, candidate.storageFilePath);
    } catch (error) {
      translateDomainError(error);
    }
  }

  async listMine(userId: string): Promise<DownloadRecordView[]> {
    const rows = await this.db
      .select()
      .from(downloadRecord)
      .where(eq(downloadRecord.miaodaUserId, userId))
      .orderBy(desc(downloadRecord.requestedAt));
    return rows.map(toView);
  }

  async listAll(): Promise<DownloadRecordView[]> {
    const rows = await this.db.select().from(downloadRecord).orderBy(desc(downloadRecord.requestedAt));
    return rows.map(toView);
  }

  private async findByRequest(userId: string, requestId: string) {
    const [row] = await this.db
      .select()
      .from(downloadRecord)
      .where(and(eq(downloadRecord.miaodaUserId, userId), eq(downloadRecord.requestId, requestId)))
      .limit(1);
    return row;
  }

  private async issue(
    row: typeof downloadRecord.$inferSelect,
    bucketId?: string,
    filePath?: string,
  ): Promise<RequestDownloadResponse> {
    let resolvedBucket = bucketId;
    let resolvedPath = filePath;
    if (resolvedBucket === undefined || resolvedPath === undefined) {
      const candidate = await this.programsService.getDownloadCandidate(row.programId, row.fileRevisionId);
      assertCurrentRevisionDownloadable(candidate.program, candidate.revision);
      resolvedBucket = candidate.storageBucketId ?? undefined;
      resolvedPath = candidate.storageFilePath ?? undefined;
    }
    if (resolvedBucket === undefined || resolvedPath === undefined) {
      throw new ConflictException('文件存储对象不可用');
    }
    const downloadUrl = await this.fileService.from(resolvedBucket).createSignedUrl(
      resolvedPath,
      DOWNLOAD_URL_TTL_SECONDS,
    );
    return { record: toView(row), downloadUrl, expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS };
  }
}
