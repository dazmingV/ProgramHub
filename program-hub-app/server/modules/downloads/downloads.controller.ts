import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { CanRole } from '@lark-apaas/fullstack-nestjs-core';
import type { Request } from 'express';

import {
  PROGRAM_ACCESS_ROLES,
  PROGRAM_ADMIN_ROLE,
  type RequestDownloadRequest,
} from '@shared/api.interface';
import { DownloadsService } from './downloads.service';

@Controller('api')
export class DownloadsController {
  constructor(private readonly downloadsService: DownloadsService) {}

  @Post('programs/:programId/downloads')
  @CanRole([...PROGRAM_ACCESS_ROLES])
  request(
    @Req() req: Request,
    @Param('programId') programId: string,
    @Body() input: RequestDownloadRequest,
  ) {
    return this.downloadsService.request(req.userContext.userId, programId, input);
  }

  @Get('downloads/mine')
  @CanRole([...PROGRAM_ACCESS_ROLES])
  listMine(@Req() req: Request) {
    return this.downloadsService.listMine(req.userContext.userId);
  }

  @Get('admin/downloads')
  @CanRole([PROGRAM_ADMIN_ROLE])
  listAll() {
    return this.downloadsService.listAll();
  }
}
