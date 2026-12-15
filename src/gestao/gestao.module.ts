import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { GestaoController } from './gestao.controller';
import { GestaoService } from './gestao.service';
import { AuditContextInterceptor } from './audit-context.interceptor';
@Module({
  controllers: [GestaoController],
  providers: [
    GestaoService,
    { provide: APP_INTERCEPTOR, useClass: AuditContextInterceptor },
  ],
  exports: [GestaoService],
})
export class GestaoModule {}
