import { Module } from '@nestjs/common';

import { PublishAdminController, PublisherApiController } from './publisher.controller';
import { PublisherService } from './publisher.service';

@Module({
  controllers: [PublisherApiController, PublishAdminController],
  providers: [PublisherService],
})
export class PublisherModule {}
