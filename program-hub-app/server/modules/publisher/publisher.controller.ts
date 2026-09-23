import type { Readable } from 'node:stream';

import { Body, Controller, Get, Headers, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { CanRole } from '@lark-apaas/fullstack-nestjs-core';

import { PUBLISHER_HEADER, PublishTokenGuard } from './publish-token.guard';
import { PublisherService, type CommitBatchResult, type CreateBatchResult } from './publisher.service';
import { BusinessException } from '@server/common/interfaces/exception.interface';
import { ResponseCode } from '@server/common/constants/api_response_code';
import { PROGRAM_ADMIN_ROLE } from '@shared/api.interface';
import type { PublishManifestV1 } from '@program-hub/contracts';
import type {
  PublishBatchDetailView,
  PublishBatchListView,
} from '@shared/api.interface';

const readRawBody = async (stream: Readable): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });

interface CreateBatchBody {
  manifest?: PublishManifestV1;
  confirmedRenames?: Array<{ from: string; to: string }>;
}

/** 本地发布工具接口：仅发布主体凭据可访问，与网页身份体系分离。 */
@Controller('api/publisher')
@UseGuards(PublishTokenGuard)
export class PublisherApiController {
  constructor(private readonly publisherService: PublisherService) {}

  @Get('manifest/last')
  async getLastManifest(@Query('repositoryId') repositoryId: string) {
    if (typeof repositoryId !== 'string' || repositoryId.length === 0 || repositoryId.length > 128) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '仓库标识无效');
    }
    const last = await this.publisherService.getLastCommittedManifest(repositoryId);
    if (last === null) return null;
    return {
      batch: {
        id: last.batch.id,
        status: last.batch.status,
        svnRevision: last.batch.svnRevision,
        manifestHash: last.batch.manifestHash,
        committedAt: last.batch.committedAt === null ? null : last.batch.committedAt.toISOString(),
      },
      manifest: last.manifest,
    };
  }

  @Get('dictionary')
  getDictionary() {
    return this.publisherService.getPublisherDictionary();
  }

  @Post('batches')
  async createBatch(
    @Headers(PUBLISHER_HEADER) publisherId: string,
    @Body() body: CreateBatchBody,
  ): Promise<CreateBatchResult> {
    if (body === null || typeof body !== 'object' || body.manifest === undefined) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '创建批次请求缺少清单');
    }
    const confirmedRenames = Array.isArray(body.confirmedRenames)
      ? body.confirmedRenames.filter(
          (rename): rename is { from: string; to: string } =>
            rename !== null &&
            typeof rename === 'object' &&
            typeof (rename as { from?: unknown }).from === 'string' &&
            typeof (rename as { to?: unknown }).to === 'string',
        )
      : [];
    return this.publisherService.createBatch({
      publisherId: typeof publisherId === 'string' ? publisherId : '',
      manifest: body.manifest,
      confirmedRenames,
    });
  }

  @Put('batches/:id/files/:sha256')
  async uploadFile(
    @Param('id') batchId: string,
    @Param('sha256') sha256: string,
    @Req() request: { body?: unknown; headers: Record<string, string | undefined> },
  ): Promise<{ ok: true }> {
    const contentType = request.headers['content-type'] ?? '';
    if (!contentType.startsWith('application/octet-stream')) {
      throw new BusinessException(ResponseCode.VALIDATION_ERROR, '上传必须使用 application/octet-stream 原始字节');
    }
    const stream = request as unknown as Readable;
    const body = await readRawBody(stream);
    await this.publisherService.uploadFile(batchId, sha256, body);
    return { ok: true };
  }

  @Post('batches/:id/commit')
  commitBatch(@Param('id') batchId: string): Promise<CommitBatchResult> {
    return this.publisherService.commitBatch(batchId);
  }

  @Get('batches/:id')
  getBatch(@Param('id') batchId: string): Promise<CreateBatchResult> {
    return this.publisherService.getBatchState(batchId);
  }
}

/** 发布管理视图：仅程序中心管理员可查看批次与变更明细。 */
@Controller('api/admin/publish')
export class PublishAdminController {
  constructor(private readonly publisherService: PublisherService) {}

  @Get('batches')
  @CanRole([PROGRAM_ADMIN_ROLE])
  listBatches(
    @Query('repositoryId') repositoryId: string | undefined,
    @Query('limit') limit: string | undefined,
  ): Promise<PublishBatchListView> {
    const parsedLimit = limit === undefined ? 50 : Number.parseInt(limit, 10);
    const bounded = Number.isSafeInteger(parsedLimit) && parsedLimit > 0 && parsedLimit <= 200 ? parsedLimit : 50;
    return this.publisherService.listBatches(
      typeof repositoryId === 'string' && repositoryId.length > 0 ? repositoryId : undefined,
      bounded,
    );
  }

  @Get('batches/:id')
  @CanRole([PROGRAM_ADMIN_ROLE])
  getBatch(@Param('id') batchId: string): Promise<PublishBatchDetailView> {
    return this.publisherService.getBatchDetail(batchId);
  }
}
