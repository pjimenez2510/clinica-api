import { Module } from '@nestjs/common';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';

import { NoticesService } from './application/notices.service';
import { NOTICES_CLOCK, NOTICES_STORE } from './application/notices.store';
import { PrismaNoticesStore } from './infrastructure/prisma-notices.store';
import { NoticesController } from './notices.controller';

/**
 * REQ-195. The bell. No access audit recorder: the bell is a worklist
 * (AV-010), and the attention it opens audits its own read.
 */
@Module({
  controllers: [NoticesController],
  providers: [
    NoticesService,
    CurrentUserService,
    { provide: NOTICES_STORE, useClass: PrismaNoticesStore },
    { provide: NOTICES_CLOCK, useValue: () => new Date() },
  ],
})
export class NoticesModule {}
