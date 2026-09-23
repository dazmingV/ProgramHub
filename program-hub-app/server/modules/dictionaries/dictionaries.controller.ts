import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { CanRole } from '@lark-apaas/fullstack-nestjs-core';

import {
  PROGRAM_ACCESS_ROLES,
  PROGRAM_ADMIN_ROLE,
  type SaveDictionaryTermRequest,
} from '@shared/api.interface';
import { BusinessException } from '@server/common/interfaces/exception.interface';
import { ResponseCode } from '@server/common/constants/api_response_code';
import { DictionariesService } from './dictionaries.service';

@Controller('api')
export class DictionariesController {
  constructor(private readonly dictionariesService: DictionariesService) {}

  @Get('dictionaries')
  @CanRole([...PROGRAM_ACCESS_ROLES])
  listEnabled() {
    return this.dictionariesService.list(true);
  }

  @Get('admin/dictionaries')
  @CanRole([PROGRAM_ADMIN_ROLE])
  listAll() {
    return this.dictionariesService.list(false);
  }

  @Put('admin/dictionaries/:termId')
  @CanRole([PROGRAM_ADMIN_ROLE])
  save(@Param('termId') termId: string, @Body() input: SaveDictionaryTermRequest) {
    if (termId !== input.id) {
      throw new BusinessException(ResponseCode.CONFLICT, '路径 ID 与字典项 ID 不一致');
    }
    return this.dictionariesService.save(input);
  }
}
