import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import { FinanceiroService } from './financeiro.service';
import { LancamentoManualService } from './lancamento-manual.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

import { CreateTransacaoDto } from './dto/create-transacao.dto';

import { RegistrarPagamentoDto } from './dto/registrar-pagamento.dto';

import { RelatorioProducaoDto } from './dto/relatorio-producao.dto';

import type { Response } from 'express';
import type { Request } from 'express';
import type { JwtPayload } from '../auth/auth.service';

@UseGuards(JwtAuthGuard)
@Controller('financeiro')
export class FinanceiroController {
  constructor(
    private readonly financeiroService: FinanceiroService,
    private readonly lancamentos: LancamentoManualService,
  ) {}

  ////////////////////////////////////////////////////////////
  // RESUMO
  ////////////////////////////////////////////////////////////

  @Get('resumo')
  resumo() {
    return this.financeiroService.resumoGeral();
  }

  ////////////////////////////////////////////////////////////
  // FLUXO
  ////////////////////////////////////////////////////////////

  @Get('fluxo')
  fluxo() {
    return this.financeiroService.fluxo();
  }

  ////////////////////////////////////////////////////////////
  // RELATÓRIO PRODUÇÃO PDF
  ////////////////////////////////////////////////////////////

  @Get('producao')
  producao(
    @Query() filtros: RelatorioProducaoDto,
    @Req() request: Request & { user: JwtPayload },
  ) {
    return this.financeiroService.obterDadosRelatorioProducao(
      filtros,
      request.user.nome,
    );
  }

  @Get('producao/pdf')
  gerarRelatorioProducao(
    @Query()
    filtros: RelatorioProducaoDto,

    @Res()
    res: Response,
    @Req()
    request: Request & { user: JwtPayload },
  ) {
    return this.financeiroService.gerarRelatorioProducaoPdf(
      filtros,
      res,
      request.user.nome,
    );
  }

  ////////////////////////////////////////////////////////////
  // CLIENTE
  ////////////////////////////////////////////////////////////

  @Get('cliente/:id')
  porCliente(
    @Param('id')
    id: string,
  ) {
    return this.financeiroService.financeiroPorCliente(id);
  }

  ////////////////////////////////////////////////////////////
  // PAGAMENTOS CLIENTE
  ////////////////////////////////////////////////////////////

  @Get('cliente/:id/pagamentos')
  pagamentosCliente(
    @Param('id')
    id: string,
  ) {
    return this.financeiroService.pagamentosCliente(id);
  }

  ////////////////////////////////////////////////////////////
  // FORNECEDOR
  ////////////////////////////////////////////////////////////

  @Get('fornecedor/:id')
  porFornecedor(
    @Param('id')
    id: string,
  ) {
    return this.financeiroService.financeiroPorFornecedor(id);
  }

  ////////////////////////////////////////////////////////////
  // PAGAMENTOS FORNECEDOR
  ////////////////////////////////////////////////////////////

  @Get('fornecedor/:id/pagamentos')
  pagamentosFornecedor(
    @Param('id')
    id: string,
  ) {
    return this.financeiroService.pagamentosFornecedor(id);
  }

  ////////////////////////////////////////////////////////////
  // PAGAMENTOS TRANSAÇÃO
  ////////////////////////////////////////////////////////////

  @Get('transacao/:id/pagamentos')
  pagamentosTransacao(
    @Param('id')
    id: string,
  ) {
    return this.financeiroService.pagamentosTransacao(id);
  }

  ////////////////////////////////////////////////////////////
  // CONTAS A RECEBER
  ////////////////////////////////////////////////////////////

  @Get('receber')
  contasReceber() {
    return this.financeiroService.contasReceber();
  }

  ////////////////////////////////////////////////////////////
  // CONTAS A PAGAR
  ////////////////////////////////////////////////////////////

  @Get('pagar')
  contasPagar() {
    return this.financeiroService.contasPagar();
  }

  ////////////////////////////////////////////////////////////
  // REGISTRAR PAGAMENTO
  ////////////////////////////////////////////////////////////

  @Post('transacao/:id/pagamento')
  registrarPagamento(
    @Param('id')
    id: string,

    @Body()
    data: RegistrarPagamentoDto,
  ) {
    return this.financeiroService.registrarPagamento(id, data);
  }

  ////////////////////////////////////////////////////////////
  // PAGAMENTO FORNECEDOR (FIFO)
  ////////////////////////////////////////////////////////////

  @Post('fornecedor/:id/pagamento')
  registrarPagamentoFornecedor(
    @Param('id')
    fornecedorId: string,

    @Body()
    data: RegistrarPagamentoDto,
  ) {
    return this.financeiroService.registrarPagamentoFornecedor(
      fornecedorId,
      data,
    );
  }

  ////////////////////////////////////////////////////////////
  // TRANSAÇÃO MANUAL
  ////////////////////////////////////////////////////////////

  @Post()
  async create(
    @Body()
    data: CreateTransacaoDto,
    @Req() request: Request & { user: JwtPayload },
    @Headers('idempotency-key') chave: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { lancamento, repetida } = await this.lancamentos.registrar(
      data,
      { id: request.user.sub, nome: request.user.nome },
      chave,
    );
    if (repetida) response.setHeader('Idempotency-Replayed', 'true');
    return lancamento;
  }

  @Get('lancamentos/:chave')
  consultarLancamento(
    @Param('chave') chave: string,
    @Req() request: Request & { user: JwtPayload },
  ) {
    return this.lancamentos.consultar(chave, request.user.sub);
  }
}
