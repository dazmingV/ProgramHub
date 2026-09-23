import { createHash, randomUUID } from 'node:crypto';

import { Inject, Injectable, HttpStatus, Logger, NotFoundException } from '@nestjs/common';
import {
  DRIZZLE_DATABASE,
  FileService,
  type PostgresJsDatabase,
} from '@lark-apaas/fullstack-nestjs-core';
import {
  CAPACITY_POLICY,
  PUBLISH_MANIFEST_VERSION,
  computePublishManifestHash,
  type DictionaryTermKind,
  type DictionaryTermRecord,
  type ParseStatus,
  type PublishManifestFileV1,
  type PublishManifestV1,
} from '@program-hub/contracts';
import { parseProgramFileName, type FileNameParseResult } from '@program-hub/core';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';

import {
  dictionaryTerm,
  fileRevision,
  program,
  programFeature,
  programMetadata,
  programModule,
  publishBatch,
  publishItem,
} from '@server/database/schema';
import { BusinessException } from '@server/common/interfaces/exception.interface';
import { ResponseCode } from '@server/common/constants/api_response_code';
import type {
  PublishActionView,
  PublishBatchDetailView,
  PublishBatchListView,
  PublishBatchStatusView,
  PublishBatchSummaryView,
  PublishChangeSummaryView,
  PublishItemView,
} from '@shared/api.interface';

const logger = new Logger('PublisherService');

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;

type BatchRow = typeof publishBatch.$inferSelect;
type ItemRow = typeof publishItem.$inferSelect;

export interface CreateBatchInput {
  publisherId: string;
  manifest: PublishManifestV1;
  confirmedRenames: ReadonlyArray<{ from: string; to: string }>;
}

export interface CreateBatchResult {
  id: string;
  status: PublishBatchStatusView;
  errorCode: string | null;
  errorMessage: string | null;
  uploadRequired: Array<{ path: string; sha256: string; sizeBytes: number }>;
}

export interface CommitBatchResult {
  id: string;
  status: PublishBatchStatusView;
  errorCode: string | null;
  errorMessage: string | null;
  changeSummary: PublishChangeSummaryView;
}

const fileNameOf = (path: string): string => path.split('/').pop() ?? path;

const asIso = (value: Date): string => value.toISOString();

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
}

@Injectable()
export class PublisherService {
  constructor(
    @Inject(DRIZZLE_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly fileService: FileService,
  ) {}

  // ---------- 查询 ----------

  async getPublisherDictionary(): Promise<DictionaryTermRecord[]> {
    const rows = await this.db.select().from(dictionaryTerm).where(eq(dictionaryTerm.enabled, true));
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as DictionaryTermKind,
      canonicalName: row.canonicalName,
      aliases: asStringArray(row.aliases),
      enabled: row.enabled,
      createdAt: '1970-01-01T00:00:00.000Z',
      updatedAt: '1970-01-01T00:00:00.000Z',
    }));
  }

  async getLastCommittedManifest(repositoryId: string): Promise<{ batch: BatchRow; manifest: PublishManifestV1 } | null> {
    const [row] = await this.db
      .select()
      .from(publishBatch)
      .where(and(eq(publishBatch.repositoryId, repositoryId), eq(publishBatch.status, 'committed')))
      .orderBy(desc(publishBatch.committedAt))
      .limit(1);
    if (row === undefined) return null;
    return { batch: row, manifest: row.manifest as PublishManifestV1 };
  }

  async listBatches(repositoryId: string | undefined, limit: number): Promise<PublishBatchListView> {
    const baseQuery = this.db.select().from(publishBatch).orderBy(desc(publishBatch.createdAt)).limit(limit);
    const rows = repositoryId === undefined ? await baseQuery : await baseQuery.where(eq(publishBatch.repositoryId, repositoryId));
    return { items: await this.toSummaries(rows) };
  }

  async getBatchDetail(batchId: string): Promise<PublishBatchDetailView> {
    const [row] = await this.db.select().from(publishBatch).where(eq(publishBatch.id, batchId)).limit(1);
    if (row === undefined) throw new NotFoundException('发布批次不存在');
    const items = await this.db.select().from(publishItem).where(eq(publishItem.batchId, batchId));
    items.sort((left, right) => left.sortOrder - right.sortOrder);
    const [summary] = await this.toSummaries([row]);
    return {
      ...summary,
      repositoryRelativePath: row.repositoryRelativePath,
      previousManifestHash: row.previousManifestHash,
      items: items.map(toItemView),
    };
  }

  async getBatchState(batchId: string): Promise<CreateBatchResult> {
    const [row] = await this.db.select().from(publishBatch).where(eq(publishBatch.id, batchId)).limit(1);
    if (row === undefined) throw new NotFoundException('发布批次不存在');
    return {
      id: row.id,
      status: row.status as PublishBatchStatusView,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      uploadRequired: await this.computeUploadRequired(row),
    };
  }

  // ---------- 创建批次 ----------

  async createBatch(input: CreateBatchInput): Promise<CreateBatchResult> {
    const manifest = this.validateManifest(input.manifest);
    const publisherId = this.validatePublisherId(input.publisherId);
    const manifestHash = computePublishManifestHash(manifest);

    // 清单哈希幂等：同一发布主体、仓库和清单哈希重复提交返回已有批次。
    const [existing] = await this.db
      .select()
      .from(publishBatch)
      .where(
        and(
          eq(publishBatch.publisherId, publisherId),
          eq(publishBatch.repositoryId, manifest.repositoryId),
          eq(publishBatch.manifestHash, manifestHash),
        ),
      )
      .limit(1);
    if (existing !== undefined) {
      return {
        id: existing.id,
        status: existing.status as PublishBatchStatusView,
        errorCode: existing.errorCode,
        errorMessage: existing.errorMessage,
        uploadRequired: existing.status === 'committed' ? [] : await this.computeUploadRequired(existing),
      };
    }

    const lastCommitted = await this.getLastCommittedManifest(manifest.repositoryId);
    const expectedPrevious = lastCommitted?.batch.manifestHash ?? null;
    if (manifest.previousManifestHash !== expectedPrevious) {
      throw new BusinessException(
        ResponseCode.CONFLICT,
        `清单基线与服务端不一致（服务端当前为 ${expectedPrevious ?? '空基线'}），请重新执行 preview 后再发布`,
        HttpStatus.CONFLICT,
      );
    }

    const dictionary = await this.getPublisherDictionary();
    const historicalBaseline = lastCommitted === null;
    const previousFiles = new Map<string, PublishManifestFileV1>(
      (lastCommitted?.manifest.files ?? []).map((file) => [file.path, file]),
    );

    interface ItemDraft {
      path: string;
      fromPath: string | null;
      action: PublishActionView;
      sha256: string | null;
      sizeBytes: number | null;
      sourceTime: string | null;
      parseStatus: ParseStatus;
      programId: string | null;
      fileRevisionId: string | null;
      errorCode: string | null;
      renameConfirmed: boolean;
    }

    const drafts: ItemDraft[] = [];
    const currentPaths = new Set<string>();
    const now = new Date();

    for (const file of manifest.files) {
      currentPaths.add(file.path);
      const parse = this.parseFile(fileNameOf(file.path), dictionary, historicalBaseline);
      const before = previousFiles.get(file.path);
      const contentChanged = before === undefined || before.sha256 !== file.sha256 || before.sizeBytes !== file.sizeBytes;
      // 内容未变化时不产生批次项目：历史基线文件保持既有身份，重试不制造噪声。
      if (!contentChanged) continue;
      if (parse.status === 'naming_error') {
        drafts.push({
          path: file.path,
          fromPath: null,
          action: before === undefined ? 'add' : 'replace',
          sha256: file.sha256,
          sizeBytes: file.sizeBytes,
          sourceTime: file.sourceTime,
          parseStatus: parse.status,
          programId: null,
          fileRevisionId: null,
          errorCode: 'naming_error',
          renameConfirmed: false,
        });
        continue;
      }
      if (!contentChanged) continue;
      drafts.push({
        path: file.path,
        fromPath: null,
        action: before === undefined ? 'add' : 'replace',
        sha256: file.sha256,
        sizeBytes: file.sizeBytes,
        sourceTime: file.sourceTime,
        parseStatus: parse.status,
        programId: randomUUID(),
        fileRevisionId: randomUUID(),
        errorCode: null,
        renameConfirmed: false,
      });
    }

    for (const previousFile of lastCommitted?.manifest.files ?? []) {
      if (currentPaths.has(previousFile.path)) continue;
      drafts.push({
        path: previousFile.path,
        fromPath: null,
        action: 'remove',
        sha256: previousFile.sha256,
        sizeBytes: previousFile.sizeBytes,
        sourceTime: null,
        parseStatus: previousFile.parseStatus,
        programId: null,
        fileRevisionId: null,
        errorCode: null,
        renameConfirmed: false,
      });
    }

    // 重命名：旧路径删除 + 同哈希新路径新增的一对一候选；只有人工确认才合并程序 ID。
    const candidates = this.findRenameCandidates(previousFiles, manifest.files);
    const candidateKeys = new Set(candidates.map((candidate) => `${candidate.from} ${candidate.to}`));
    for (const rename of input.confirmedRenames) {
      if (!candidateKeys.has(`${rename.from} ${rename.to}`)) {
        throw new BusinessException(
          ResponseCode.VALIDATION_ERROR,
          `${rename.from} -> ${rename.to} 不是可核实的重命名候选，拒绝确认`,
        );
      }
    }

    const confirmed = new Set(input.confirmedRenames.map((rename) => `${rename.from} ${rename.to}`));
    const filtered = drafts.filter((draft) => {
      if (draft.action !== 'add' && draft.action !== 'remove') return true;
      if (draft.sha256 === null) return true;
      for (const candidate of candidates) {
        if (candidate.sha256 !== draft.sha256) continue;
        if (!confirmed.has(`${candidate.from} ${candidate.to}`)) continue;
        if (draft.action === 'add' && draft.path === candidate.to) return false;
        if (draft.action === 'remove' && draft.path === candidate.from) return false;
      }
      return true;
    });

    for (const candidate of candidates) {
      if (!confirmed.has(`${candidate.from} ${candidate.to}`)) continue;
      const parse = this.parseFile(fileNameOf(candidate.to), dictionary, historicalBaseline);
      filtered.push({
        path: candidate.to,
        fromPath: candidate.from,
        action: 'rename',
        sha256: candidate.sha256,
        sizeBytes: candidate.sizeBytes,
        sourceTime: manifest.files.find((file) => file.path === candidate.to)?.sourceTime ?? null,
        parseStatus: parse.status,
        programId: null,
        fileRevisionId: null,
        errorCode: parse.status === 'naming_error' ? 'naming_error' : null,
        renameConfirmed: true,
      });
    }

    const batchId = randomUUID();
    // 同一路径的程序身份跨批次保持稳定：已存在则复用原程序 ID 与内容修订 ID。
    for (const draft of filtered) {
      if (draft.programId === null || draft.errorCode !== null) continue;
      const [existing] = await this.db
        .select({ id: program.id })
        .from(program)
        .where(eq(program.sourcePath, draft.path))
        .limit(1);
      if (existing !== undefined) draft.programId = existing.id;
      if (draft.sha256 !== null && draft.sizeBytes !== null) {
        const [existingRevision] = await this.db
          .select({ id: fileRevision.id })
          .from(fileRevision)
          .where(
            and(
              eq(fileRevision.programId, draft.programId),
              eq(fileRevision.sha256, draft.sha256),
              eq(fileRevision.sizeBytes, draft.sizeBytes),
            ),
          )
          .limit(1);
        if (existingRevision !== undefined) draft.fileRevisionId = existingRevision.id;
      }
    }
    await this.db.insert(publishBatch).values({
      id: batchId,
      publisherId,
      repositoryId: manifest.repositoryId,
      repositoryRelativePath: manifest.repositoryRelativePath,
      svnRevision: manifest.svnRevision,
      manifestHash,
      previousManifestHash: manifest.previousManifestHash,
      status: 'draft',
      manifest,
      createdAt: now,
      updatedAt: now,
    });
    if (filtered.length > 0) {
      await this.db.insert(publishItem).values(
        filtered.map((draft, index) => ({
          id: randomUUID(),
          batchId,
          path: draft.path,
          fromPath: draft.fromPath,
          action: draft.action,
          sha256: draft.sha256,
          sizeBytes: draft.sizeBytes,
          sourceTime: draft.sourceTime === null ? null : new Date(draft.sourceTime),
          parseStatus: draft.parseStatus,
          programId: draft.programId,
          fileRevisionId: draft.fileRevisionId,
          errorCode: draft.errorCode,
          renameConfirmed: draft.renameConfirmed,
          sortOrder: index,
          createdAt: now,
        })),
      );
    }

    // 预建程序占位行，使上传阶段的文件修订满足外键；没有当前修订时不对外可见。
    for (const draft of filtered) {
      if (draft.programId === null || draft.errorCode !== null) continue;
      await this.db
        .insert(program)
        .values({
          id: draft.programId,
          sourcePath: draft.path,
          currentFileName: fileNameOf(draft.path),
          status: 'active',
          parseStatus: draft.parseStatus,
          currentRevisionId: null,
          businessUpdatedAt: draft.sourceTime === null ? now : new Date(draft.sourceTime),
          syncedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: program.sourcePath });
    }

    const [row] = await this.db.select().from(publishBatch).where(eq(publishBatch.id, batchId)).limit(1);
    if (row === undefined) throw new BusinessException(ResponseCode.INTERNAL_ERROR, '创建发布批次失败');
    return {
      id: batchId,
      status: 'draft',
      errorCode: null,
      errorMessage: null,
      uploadRequired: await this.computeUploadRequired(row),
    };
  }

  // ---------- 上传 ----------

  async uploadFile(batchId: string, sha256: string, body: Buffer): Promise<void> {
    const batch = await this.requireBatch(batchId);
    if (batch.status === 'committed') return;
    // 失败批次允许继续上传并重新提交，提交步骤幂等，可从中断点恢复。
    const items = await this.db
      .select()
      .from(publishItem)
      .where(and(eq(publishItem.batchId, batchId), eq(publishItem.sha256, sha256)));
    const item = items.find((entry) => entry.errorCode === null && entry.fileRevisionId !== null);
    if (item === undefined || item.fileRevisionId === null || item.sizeBytes === null || item.programId === null) {
      throw new NotFoundException('该内容哈希不属于需要上传的批次项目');
    }
    if (item.sizeBytes !== body.length) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, `文件大小不匹配：清单 ${item.sizeBytes} 字节，实际 ${body.length} 字节`);
    }
    if (item.sizeBytes > CAPACITY_POLICY.baselineLargestFileBytes) {
      throw new BusinessException(
        ResponseCode.VALIDATION_ERROR,
        `单文件超过 ${CAPACITY_POLICY.baselineLargestFileBytes / 1_000_000} MB 基线，拒绝上传`,
      );
    }
    const actualHash = createHash('sha256').update(body).digest('hex');
    if (actualHash !== sha256) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '文件 SHA-256 与清单不一致，拒绝上传');
    }

    const bucket = await this.fileService.getDefaultBucket();
    const filePath = `publish/${batch.repositoryId}/${sha256}`;
    await this.fileService.from(bucket).upload(body, {
      filePath,
      contentType: 'application/zip',
      upsert: true,
    });
    const now = new Date();
    await this.db
      .insert(fileRevision)
      .values({
        id: item.fileRevisionId,
        programId: item.programId,
        sha256,
        sizeBytes: item.sizeBytes,
        storageBucketId: bucket,
        storageFilePath: filePath,
        status: 'staged',
        fileNameSnapshot: fileNameOf(item.path),
        sourceUpdatedAt: item.sourceTime ?? now,
        createdAt: now,
      })
      .onConflictDoNothing({ target: [fileRevision.programId, fileRevision.sha256, fileRevision.sizeBytes] });
    await this.db
      .update(publishBatch)
      .set({ status: 'uploading', updatedAt: now })
      .where(eq(publishBatch.id, batchId));
  }

  // ---------- 提交 ----------

  async commitBatch(batchId: string): Promise<CommitBatchResult> {
    const batch = await this.requireBatch(batchId);
    if (batch.status === 'committed') {
      return { id: batchId, status: 'committed', errorCode: null, errorMessage: null, changeSummary: await this.changeSummaryOf(batchId) };
    }
    const items = await this.db.select().from(publishItem).where(eq(publishItem.batchId, batchId));
    items.sort((left, right) => left.sortOrder - right.sortOrder);
    const dictionary = await this.getPublisherDictionary();
    const historicalBaseline = batch.previousManifestHash === null;
    const now = new Date();

    try {
      for (const item of items) {
        if (item.errorCode !== null) continue;
        if (item.action === 'add' || item.action === 'replace') {
          await this.commitContentItem(item, dictionary, now);
        } else if (item.action === 'rename') {
          await this.commitRenameItem(item, dictionary, now);
        } else if (item.action === 'remove') {
          await this.commitRemoveItem(item, now);
        }
      }
      await this.db
        .update(publishBatch)
        .set({ status: 'committed', committedAt: now, errorCode: null, errorMessage: null, updatedAt: now })
        .where(eq(publishBatch.id, batchId));
      logger.log(`发布批次 ${batchId} 已提交（r${batch.svnRevision}）`);
      return { id: batchId, status: 'committed', errorCode: null, errorMessage: null, changeSummary: await this.changeSummaryOf(batchId) };
    } catch (error) {
      const code = error instanceof BusinessException ? error.code : ResponseCode.INTERNAL_ERROR;
      const message = error instanceof Error ? error.message : '未知错误';
      await this.db
        .update(publishBatch)
        .set({ status: 'failed', errorCode: code, errorMessage: message, updatedAt: now })
        .where(eq(publishBatch.id, batchId));
      logger.error(`发布批次 ${batchId} 提交失败：${message}`, error instanceof Error ? error.stack : undefined);
      throw new BusinessException(ResponseCode.BUSINESS_ERROR, `发布批次提交失败：${message}`, HttpStatus.CONFLICT);
    }
  }

  private async commitContentItem(item: ItemRow, dictionary: DictionaryTermRecord[], now: Date): Promise<void> {
    if (item.programId === null || item.fileRevisionId === null || item.sha256 === null || item.sizeBytes === null) {
      throw new BusinessException(ResponseCode.INTERNAL_ERROR, `批次项目 ${item.path} 缺少程序或修订标识`);
    }
    await this.db
      .insert(program)
      .values({
        id: item.programId,
        sourcePath: item.path,
        currentFileName: fileNameOf(item.path),
        status: 'active',
        parseStatus: item.parseStatus,
        currentRevisionId: null,
        businessUpdatedAt: item.sourceTime ?? now,
        syncedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: program.sourcePath });
    const [existing] = await this.db.select().from(program).where(eq(program.sourcePath, item.path)).limit(1);
    if (existing === undefined) throw new BusinessException(ResponseCode.INTERNAL_ERROR, `程序 ${item.path} 创建失败`);

    const [updatedRevision] = await this.db
      .update(fileRevision)
      .set({ status: 'available', verifiedAt: now })
      .where(and(eq(fileRevision.id, item.fileRevisionId), eq(fileRevision.status, 'staged')))
      .returning();
    if (updatedRevision === undefined) {
      const [current] = await this.db.select().from(fileRevision).where(eq(fileRevision.id, item.fileRevisionId)).limit(1);
      if (current === undefined || current.status !== 'available') {
        throw new BusinessException(ResponseCode.BUSINESS_ERROR, `文件修订尚未上传或不可用：${item.path}`);
      }
    }

    await this.db
      .update(program)
      .set({
        currentFileName: fileNameOf(item.path),
        parseStatus: item.parseStatus,
        currentRevisionId: item.fileRevisionId,
        businessUpdatedAt: item.sourceTime ?? now,
        syncedAt: now,
        status: 'active',
        updatedAt: now,
      })
      .where(eq(program.id, existing.id));

    await this.applyMetadata(existing.id, item.path, item.parseStatus as ParseStatus, dictionary);
  }

  private async commitRenameItem(item: ItemRow, dictionary: DictionaryTermRecord[], now: Date): Promise<void> {
    if (item.fromPath === null) {
      throw new BusinessException(ResponseCode.INTERNAL_ERROR, `重命名项目 ${item.path} 缺少来源路径`);
    }
    const [source] = await this.db.select().from(program).where(eq(program.sourcePath, item.fromPath)).limit(1);
    if (source === undefined) {
      throw new BusinessException(ResponseCode.BUSINESS_ERROR, `重命名来源程序不存在：${item.fromPath}`);
    }
    await this.db
      .update(program)
      .set({
        sourcePath: item.path,
        currentFileName: fileNameOf(item.path),
        parseStatus: item.parseStatus,
        syncedAt: now,
        updatedAt: now,
      })
      .where(eq(program.id, source.id));
    await this.applyMetadata(source.id, item.path, item.parseStatus as ParseStatus, dictionary);
  }

  private async commitRemoveItem(item: ItemRow, now: Date): Promise<void> {
    const [existing] = await this.db.select().from(program).where(eq(program.sourcePath, item.path)).limit(1);
    if (existing === undefined) return;
    await this.db
      .update(program)
      .set({ status: 'inactive', syncedAt: now, updatedAt: now })
      .where(eq(program.id, existing.id));
  }

  private async applyMetadata(
    programId: string,
    path: string,
    parseStatus: ParseStatus,
    dictionary: DictionaryTermRecord[],
  ): Promise<void> {
    if (parseStatus !== 'structured') {
      await this.db.delete(programMetadata).where(eq(programMetadata.programId, programId));
      await this.db.delete(programFeature).where(eq(programFeature.programId, programId));
      await this.db.delete(programModule).where(eq(programModule.programId, programId));
      return;
    }
    const parse = this.parseFile(fileNameOf(path), dictionary, false);
    if (parse.status !== 'structured' || parse.metadata === null) {
      throw new BusinessException(ResponseCode.INTERNAL_ERROR, `元数据解析失败：${path}`);
    }
    const metadata = parse.metadata;
    await this.db
      .insert(programMetadata)
      .values({
        programId,
        customerId: metadata.customerId,
        customerName: metadata.customerName,
        modelId: metadata.modelId,
        modelName: metadata.modelName,
        tubeCountId: metadata.tubeCountId,
        tubeCountName: metadata.tubeCountName,
        version: metadata.version,
      })
      .onConflictDoUpdate({
        target: programMetadata.programId,
        set: {
          customerId: metadata.customerId,
          customerName: metadata.customerName,
          modelId: metadata.modelId,
          modelName: metadata.modelName,
          tubeCountId: metadata.tubeCountId,
          tubeCountName: metadata.tubeCountName,
          version: metadata.version,
        },
      });
    await this.db.delete(programFeature).where(eq(programFeature.programId, programId));
    await this.db.delete(programModule).where(eq(programModule.programId, programId));
    if (metadata.featureIds.length > 0) {
      await this.db.insert(programFeature).values(
        metadata.featureIds.map((termId, index) => ({
          programId,
          termId,
          nameSnapshot: metadata.featureNames[index] ?? termId,
        })),
      );
    }
    if (metadata.moduleIds.length > 0) {
      await this.db.insert(programModule).values(
        metadata.moduleIds.map((termId, index) => ({
          programId,
          termId,
          nameSnapshot: metadata.moduleNames[index] ?? termId,
        })),
      );
    }
  }

  // ---------- 内部工具 ----------

  private async requireBatch(batchId: string): Promise<BatchRow> {
    const [row] = await this.db.select().from(publishBatch).where(eq(publishBatch.id, batchId)).limit(1);
    if (row === undefined) throw new NotFoundException('发布批次不存在');
    return row;
  }

  private async computeUploadRequired(batch: BatchRow): Promise<Array<{ path: string; sha256: string; sizeBytes: number }>> {
    const items = await this.db
      .select()
      .from(publishItem)
      .where(and(eq(publishItem.batchId, batch.id), isNull(publishItem.errorCode)));
    const required: Array<{ path: string; sha256: string; sizeBytes: number }> = [];
    for (const item of items) {
      if (item.action !== 'add' && item.action !== 'replace') continue;
      if (item.programId === null || item.sha256 === null || item.sizeBytes === null) continue;
      const [existing] = await this.db
        .select({ storageBucketId: fileRevision.storageBucketId })
        .from(fileRevision)
        .where(
          and(
            eq(fileRevision.programId, item.programId),
            eq(fileRevision.sha256, item.sha256),
            eq(fileRevision.sizeBytes, item.sizeBytes),
          ),
        )
        .limit(1);
      if (existing?.storageBucketId != null) continue;
      required.push({ path: item.path, sha256: item.sha256, sizeBytes: item.sizeBytes });
    }
    return required;
  }

  private async changeSummaryOf(batchId: string): Promise<PublishChangeSummaryView> {
    const items = await this.db.select().from(publishItem).where(eq(publishItem.batchId, batchId));
    const summary: PublishChangeSummaryView = { add: 0, replace: 0, rename: 0, remove: 0, error: 0 };
    for (const item of items) {
      if (item.errorCode !== null) {
        summary.error += 1;
      } else if (item.action === 'add') {
        summary.add += 1;
      } else if (item.action === 'replace') {
        summary.replace += 1;
      } else if (item.action === 'rename') {
        summary.rename += 1;
      } else if (item.action === 'remove') {
        summary.remove += 1;
      }
    }
    return summary;
  }

  private async toSummaries(rows: BatchRow[]): Promise<PublishBatchSummaryView[]> {
    if (rows.length === 0) return [];
    const items = await this.db
      .select()
      .from(publishItem)
      .where(inArray(publishItem.batchId, rows.map((row) => row.id)));
    const byBatch = new Map<string, PublishChangeSummaryView>();
    for (const item of items) {
      const summary = byBatch.get(item.batchId) ?? { add: 0, replace: 0, rename: 0, remove: 0, error: 0 };
      if (item.errorCode !== null) summary.error += 1;
      else if (item.action === 'add') summary.add += 1;
      else if (item.action === 'replace') summary.replace += 1;
      else if (item.action === 'rename') summary.rename += 1;
      else if (item.action === 'remove') summary.remove += 1;
      byBatch.set(item.batchId, summary);
    }
    return rows.map((row) => ({
      id: row.id,
      publisherId: row.publisherId,
      repositoryId: row.repositoryId,
      svnRevision: row.svnRevision,
      manifestHash: row.manifestHash,
      status: row.status as PublishBatchStatusView,
      committedAt: row.committedAt === null ? null : asIso(row.committedAt),
      createdAt: asIso(row.createdAt),
      changeSummary: byBatch.get(row.id) ?? { add: 0, replace: 0, rename: 0, remove: 0, error: 0 },
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
    }));
  }

  private validateManifest(input: unknown): PublishManifestV1 {
    if (input === null || typeof input !== 'object') {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '发布清单格式无效');
    }
    const manifest = input as Partial<PublishManifestV1>;
    if (manifest.version !== PUBLISH_MANIFEST_VERSION) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, `只支持清单版本 ${PUBLISH_MANIFEST_VERSION}`);
    }
    if (typeof manifest.repositoryId !== 'string' || manifest.repositoryId.length === 0 || manifest.repositoryId.length > 128) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '清单仓库标识无效');
    }
    if (typeof manifest.svnRevision !== 'string' || !/^[0-9]+$/u.test(manifest.svnRevision)) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '清单 SVN 修订号无效');
    }
    if (typeof manifest.repositoryRelativePath !== 'string') {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '清单相对路径无效');
    }
    if (!Array.isArray(manifest.files)) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '清单文件列表无效');
    }
    const paths = new Set<string>();
    for (const file of manifest.files as Partial<PublishManifestFileV1>[]) {
      if (typeof file.path !== 'string' || file.path.length === 0 || file.path.length > 1024 || file.path.startsWith('/') || file.path.includes('\\') || file.path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
        throw new BusinessException(ResponseCode.VALIDATION_ERROR, `清单路径非法：${String(file.path)}`);
      }
      if (paths.has(file.path)) {
        throw new BusinessException(ResponseCode.VALIDATION_ERROR, `清单路径重复：${file.path}`);
      }
      paths.add(file.path);
      if (typeof file.sha256 !== 'string' || !SHA256_PATTERN.test(file.sha256)) {
        throw new BusinessException(ResponseCode.VALIDATION_ERROR, `清单哈希非法：${file.path}`);
      }
      if (typeof file.sizeBytes !== 'number' || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes <= 0) {
        throw new BusinessException(ResponseCode.VALIDATION_ERROR, `清单大小非法：${file.path}`);
      }
      if (typeof file.sourceTime !== 'string' || !ISO_PATTERN.test(file.sourceTime) || Number.isNaN(Date.parse(file.sourceTime))) {
        throw new BusinessException(ResponseCode.VALIDATION_ERROR, `清单时间非法：${file.path}`);
      }
      if (!['structured', 'legacy_unstructured', 'naming_error'].includes(file.parseStatus as string)) {
        throw new BusinessException(ResponseCode.VALIDATION_ERROR, `清单解析状态非法：${file.path}`);
      }
    }
    return manifest as PublishManifestV1;
  }

  private validatePublisherId(input: unknown): string {
    if (typeof input !== 'string' || input.trim().length === 0 || input.length > 128) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '发布主体标识无效');
    }
    return input.trim();
  }

  private parseFile(fileName: string, dictionary: DictionaryTermRecord[], historicalBaseline: boolean): FileNameParseResult {
    return parseProgramFileName({ fileName, dictionary, historicalBaseline });
  }

  private findRenameCandidates(
    previousFiles: Map<string, PublishManifestFileV1>,
    currentFiles: readonly PublishManifestFileV1[],
  ): Array<{ from: string; to: string; sha256: string; sizeBytes: number }> {
    const currentPaths = new Set(currentFiles.map((file) => file.path));
    const currentByHash = new Map<string, PublishManifestFileV1[]>();
    for (const file of currentFiles) {
      const list = currentByHash.get(file.sha256) ?? [];
      list.push(file);
      currentByHash.set(file.sha256, list);
    }
    const candidates: Array<{ from: string; to: string; sha256: string; sizeBytes: number }> = [];
    const consumedHashes = new Set<string>();
    for (const [path, previousFile] of previousFiles) {
      if (currentPaths.has(path)) continue;
      const matches = currentByHash.get(previousFile.sha256) ?? [];
      if (matches.length !== 1) continue;
      const match = matches[0];
      if (match === undefined || match.path === path || consumedHashes.has(previousFile.sha256)) continue;
      // 该哈希的旧路径删除必须唯一，否则属于歧义。
      const removedSiblings = [...previousFiles.values()].filter(
        (entry) => entry.sha256 === previousFile.sha256 && !currentPaths.has(entry.path),
      );
      if (removedSiblings.length !== 1) continue;
      consumedHashes.add(previousFile.sha256);
      candidates.push({ from: path, to: match.path, sha256: previousFile.sha256, sizeBytes: previousFile.sizeBytes });
    }
    return candidates;
  }
}

function toItemView(row: ItemRow): PublishItemView {
  return {
    path: row.path,
    fromPath: row.fromPath,
    action: row.action as PublishActionView,
    sha256: row.sha256,
    sizeBytes: row.sizeBytes,
    parseStatus: row.parseStatus as PublishItemView['parseStatus'],
    errorCode: row.errorCode,
    renameConfirmed: row.renameConfirmed,
  };
}
