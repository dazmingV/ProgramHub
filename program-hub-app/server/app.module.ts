import { APP_FILTER } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { PlatformModule } from '@lark-apaas/fullstack-nestjs-core';

import { GlobalExceptionFilter } from './common/filters/exception.filter';
import { ViewModule } from './modules/view/view.module';
import { DictionariesModule } from './modules/dictionaries/dictionaries.module';
import { DownloadsModule } from './modules/downloads/downloads.module';
import { ProgramsModule } from './modules/programs/programs.module';
import { PublisherModule } from './modules/publisher/publisher.module';
import { RoleManagerModule } from './modules/role-manager/role-manager.module';

@Module({
  imports: [
    // 平台 Module，提供平台能力
    PlatformModule.forRoot(),
    // ====== @route-section: business-modules START ======
    ProgramsModule,
    DictionariesModule,
    DownloadsModule,
    RoleManagerModule,
    PublisherModule,
    // ====== @route-section: business-modules END ======

    // ⚠️ @route-order: last
    // ViewModule is the fallback route module, must be registered last.
    ViewModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
  ],
})
export class AppModule {}
