import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { GestaoController } from './gestao.controller';
import { GestaoService } from './gestao.service';
import { ArquivoOperacaoController } from './arquivo-operacao.controller';
import { ArquivoOperacaoService } from './arquivo-operacao.service';
import { AuditContextInterceptor } from './audit-context.interceptor';
@Module({
  controllers: [GestaoController, ArquivoOperacaoController],
  providers: [
    GestaoService,
    ArquivoOperacaoService,
    { provide: APP_INTERCEPTOR, useClass: AuditContextInterceptor },
  ],
  exports: [GestaoService],
})
export class GestaoModule {}
