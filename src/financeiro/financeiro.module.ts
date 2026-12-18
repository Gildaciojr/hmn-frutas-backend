import { AcordosController } from './acordos.controller';
import { AcordosService } from './acordos.service';
import { BuscaFinanceiraService } from './busca-financeira.service';
import { PagamentosSelecionadosController } from './pagamentos-selecionados.controller';
import { PagamentosSelecionadosService } from './pagamentos-selecionados.service';
import { EstornoPagamentoController } from './estorno-pagamento.controller';
import { EstornoPagamentoService } from './estorno-pagamento.service';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { NegotiatedTitleInterceptor } from '../common/interceptors/negotiated-title.interceptor';

import { PrismaModule } from '../prisma/prisma.module';

import { AlertasModule } from '../alertas/alertas.module';

import { FinanceiroController } from './financeiro.controller';

import { FinanceiroService } from './financeiro.service';
import { LancamentoManualService } from './lancamento-manual.service';

@Module({
  imports: [PrismaModule, AlertasModule],

  controllers: [
    FinanceiroController,
    AcordosController,
    PagamentosSelecionadosController,
    EstornoPagamentoController,
  ],

  providers: [
    FinanceiroService,
    AcordosService,
    PagamentosSelecionadosService,
    EstornoPagamentoService,
    LancamentoManualService,
    BuscaFinanceiraService,
    { provide: APP_INTERCEPTOR, useClass: NegotiatedTitleInterceptor },
  ],

  exports: [FinanceiroService],
})
export class FinanceiroModule {}
