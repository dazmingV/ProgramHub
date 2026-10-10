import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DRIZZLE_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import type { FileRevisionRecord, ProgramMetadataRecord, ProgramRecord } from '@program-hub/contracts';
import {
  DomainValidationError,
  findExactMatches,
  searchPrograms,
  type SearchCandidate,
} from '@program-hub/core';
import { and, eq } from 'drizzle-orm';

import { fileRevision, program, programFeature, programMetadata, programModule } from '@server/database/schema';
import { BusinessException } from '@server/common/interfaces/exception.interface';
import { ResponseCode } from '@server/common/constants/api_response_code';
import type {
  MatchProgramsRequest,
  MatchProgramsResponse,
  ProgramView,
  SearchProgramsResponse,
} from '@shared/api.interface';

export interface LoadedCandidate {
  program: ProgramRecord;
  revision: FileRevisionRecord;
  metadata: ProgramMetadataRecord | null;
  storageBucketId: string | null;
  storageFilePath: string | null;
}

type ViewCandidate = Pick<LoadedCandidate, 'program' | 'revision' | 'metadata'>;

function asIso(value: Date): string {
  return value.toISOString();
}

function toBusinessException(error: unknown): never {
  if (error instanceof DomainValidationError) {
    throw new BusinessException(ResponseCode.VALIDATION_ERROR, error.message);
  }
  throw error;
}

@Injectable()
export class ProgramsService {
  constructor(@Inject(DRIZZLE_DATABASE) private readonly db: PostgresJsDatabase) {}

  async match(input: MatchProgramsRequest): Promise<MatchProgramsResponse> {
    try {
      if (
        input === null ||
        typeof input !== 'object' ||
        !['updated_desc', 'file_name_asc'].includes(input.sort) ||
        (input.featureIds !== undefined && !this.isStringArray(input.featureIds)) ||
        (input.moduleIds !== undefined && !this.isStringArray(input.moduleIds))
      ) {
        throw new DomainValidationError('invalid_match_query', '匹配条件格式无效。');
      }
      const [candidates, commonCustomerId] = await Promise.all([
        this.loadCandidates(),
        this.getCommonCustomerId(),
      ]);
      const result = findExactMatches(
        candidates.filter(
          (candidate): candidate is LoadedCandidate & { metadata: ProgramMetadataRecord } =>
            candidate.metadata !== null,
        ),
        { ...input, commonCustomerId },
      );
      return {
        status: result.status,
        missingFields: [...result.missingFields],
        items: result.items.map((candidate) => this.toView(candidate)),
      };
    } catch (error) {
      toBusinessException(error);
    }
  }

  async search(fileNameContains: string, sort: 'updated_desc' | 'file_name_asc'): Promise<SearchProgramsResponse> {
    try {
      if (!['updated_desc', 'file_name_asc'].includes(sort)) {
        throw new DomainValidationError('invalid_sort', '排序方式无效。');
      }
      const candidates = await this.loadCandidates();
      const results = searchPrograms(candidates satisfies SearchCandidate[], { fileNameContains, sort });
      return { items: results.map((candidate) => this.toView(candidate)) };
    } catch (error) {
      toBusinessException(error);
    }
  }

  async get(programId: string): Promise<ProgramView> {
    const candidate = (await this.loadCandidates()).find((item) => item.program.id === programId);
    if (candidate === undefined || candidate.program.status !== 'active' || candidate.revision.status !== 'available') {
      throw new NotFoundException('程序不存在或已失效');
    }
    return this.toView(candidate);
  }

  async getDownloadCandidate(programId: string, revisionId: string): Promise<LoadedCandidate> {
    const candidate = (await this.loadCandidates()).find(
      (item) => item.program.id === programId && item.revision.id === revisionId,
    );
    if (candidate === undefined) throw new NotFoundException('程序或文件修订不存在');
    return candidate;
  }

  private async getCommonCustomerId(): Promise<string> {
    const rows = await this.db.execute<{ id: string }>(
      `select id from dictionary_term where kind = 'customer' and canonical_name = '通用' limit 1`,
    );
    const row = rows[0];
    if (row === undefined) {
      throw new BusinessException(ResponseCode.BUSINESS_ERROR, '配置字典缺少“通用”客户项');
    }
    return row.id;
  }

  private async loadCandidates(): Promise<LoadedCandidate[]> {
    const rows = await this.db
      .select({ program, revision: fileRevision, metadata: programMetadata, feature: programFeature, module: programModule })
      .from(program)
      .innerJoin(fileRevision, eq(program.currentRevisionId, fileRevision.id))
      .leftJoin(programMetadata, eq(program.id, programMetadata.programId))
      .leftJoin(programFeature, eq(program.id, programFeature.programId))
      .leftJoin(programModule, eq(program.id, programModule.programId));
    const grouped = new Map<string, {
      row: (typeof rows)[number];
      features: Map<string, string>;
      modules: Map<string, string>;
    }>();
    for (const row of rows) {
      let candidate = grouped.get(row.program.id);
      if (candidate === undefined) {
        candidate = { row, features: new Map(), modules: new Map() };
        grouped.set(row.program.id, candidate);
      }
      if (row.feature !== null) candidate.features.set(row.feature.termId, row.feature.nameSnapshot);
      if (row.module !== null) candidate.modules.set(row.module.termId, row.module.nameSnapshot);
    }

    return [...grouped.values()].map(({ row, features, modules }) => {
      const featureValues = [...features].sort(([left], [right]) => left.localeCompare(right));
      const moduleValues = [...modules].sort(([left], [right]) => left.localeCompare(right));
      return {
        program: {
          id: row.program.id,
          sourcePath: row.program.sourcePath,
          currentFileName: row.program.currentFileName,
          status: row.program.status as ProgramRecord['status'],
          parseStatus: row.program.parseStatus as ProgramRecord['parseStatus'],
          currentRevisionId: row.program.currentRevisionId,
          businessUpdatedAt: asIso(row.program.businessUpdatedAt),
          syncedAt: asIso(row.program.syncedAt),
        },
        revision: {
          id: row.revision.id,
          programId: row.revision.programId,
          sha256: row.revision.sha256,
          sizeBytes: row.revision.sizeBytes,
          storageToken:
            row.revision.storageBucketId !== null && row.revision.storageFilePath !== null
              ? `${row.revision.storageBucketId}:${row.revision.storageFilePath}`
              : null,
          status: row.revision.status as FileRevisionRecord['status'],
          fileNameSnapshot: row.revision.fileNameSnapshot,
          sourceUpdatedAt: asIso(row.revision.sourceUpdatedAt),
          createdAt: asIso(row.revision.createdAt),
          verifiedAt: row.revision.verifiedAt === null ? null : asIso(row.revision.verifiedAt),
        },
        metadata:
          row.metadata === null
            ? null
            : {
                programId: row.metadata.programId,
                customerId: row.metadata.customerId,
                customerName: row.metadata.customerName,
                modelId: row.metadata.modelId,
                modelName: row.metadata.modelName,
                tubeCountId: row.metadata.tubeCountId,
                tubeCountName: row.metadata.tubeCountName,
                featureIds: featureValues.map(([id]) => id),
                featureNames: featureValues.map(([, name]) => name),
                moduleIds: moduleValues.map(([id]) => id),
                moduleNames: moduleValues.map(([, name]) => name),
                version: row.metadata.version,
              },
        storageBucketId: row.revision.storageBucketId,
        storageFilePath: row.revision.storageFilePath,
      } satisfies LoadedCandidate;
    });
  }

  private toView(candidate: ViewCandidate): ProgramView {
    const { metadata } = candidate;
    return {
      id: candidate.program.id,
      fileRevisionId: candidate.revision.id,
      fileName: candidate.program.currentFileName,
      parseStatus: candidate.program.parseStatus as ProgramView['parseStatus'],
      businessUpdatedAt: candidate.program.businessUpdatedAt,
      sizeBytes: candidate.revision.sizeBytes,
      customerId: metadata?.customerId ?? null,
      customerName: metadata?.customerName ?? null,
      modelId: metadata?.modelId ?? null,
      modelName: metadata?.modelName ?? null,
      tubeCountId: metadata?.tubeCountId ?? null,
      tubeCountName: metadata?.tubeCountName ?? null,
      featureIds: metadata === null ? [] : [...metadata.featureIds],
      featureNames: metadata === null ? [] : [...metadata.featureNames],
      moduleIds: metadata === null ? [] : [...metadata.moduleIds],
      moduleNames: metadata === null ? [] : [...metadata.moduleNames],
      version: metadata?.version ?? null,
    };
  }

  private isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === 'string');
  }
}
