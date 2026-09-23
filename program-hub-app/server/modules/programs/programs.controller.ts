import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CanRole } from '@lark-apaas/fullstack-nestjs-core';

import { PROGRAM_ACCESS_ROLES, type MatchProgramsRequest } from '@shared/api.interface';
import { ProgramsService } from './programs.service';

@Controller('api/programs')
export class ProgramsController {
  constructor(private readonly programsService: ProgramsService) {}

  @Post('match')
  @CanRole([...PROGRAM_ACCESS_ROLES])
  match(@Body() input: MatchProgramsRequest) {
    return this.programsService.match(input);
  }

  @Get()
  @CanRole([...PROGRAM_ACCESS_ROLES])
  search(
    @Query('q') query = '',
    @Query('sort') sort: 'updated_desc' | 'file_name_asc' = 'updated_desc',
  ) {
    return this.programsService.search(query, sort);
  }

  @Get(':programId')
  @CanRole([...PROGRAM_ACCESS_ROLES])
  get(@Param('programId') programId: string) {
    return this.programsService.get(programId);
  }
}
