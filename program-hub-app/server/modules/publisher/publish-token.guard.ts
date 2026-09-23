import { randomUUID } from 'node:crypto';

import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

export const PUBLISH_TOKEN_HEADER = 'x-program-hub-publish-token';
export const PUBLISHER_HEADER = 'x-program-hub-publisher';

/** 本地发布主体鉴权：共享发布令牌，与网页角色体系完全分离。 */
@Injectable()
export class PublishTokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.PROGRAM_HUB_PUBLISH_TOKEN;
    if (!expected) {
      throw new ServiceUnavailableException('服务端未配置 PROGRAM_HUB_PUBLISH_TOKEN，发布接口不可用');
    }
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    const provided = request.headers[PUBLISH_TOKEN_HEADER] ?? '';
    const providedBuffer = Buffer.from(provided);
    const expectedBuffer = Buffer.from(expected);
    if (providedBuffer.length !== expectedBuffer.length || !timingSafeEqual(providedBuffer, expectedBuffer)) {
      throw new UnauthorizedException('发布凭据无效');
    }
    return true;
  }
}
