import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { JwtPayload } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { IdempotentReplay } from '../common/utils/operational-intention';
import { RejectedIntention } from '../common/utils/intention-rejection';
import { GestaoService } from './gestao.service';
import {
  ConsultarAuditoriaDto,
  ExcluirCadastroDto,
  SituacaoCadastroDto,
  TipoCadastro,
} from './gestao.dto';
import { EncerrarSaldoDto } from '../common/dto/decisao-gestao.dto';
export enum TipoOperacaoGestao {
  VENDAS = 'vendas',
  COMPRAS = 'compras',
}
@UseGuards(JwtAuthGuard)
@Controller('gestao')
export class GestaoController {
  constructor(private readonly service: GestaoService) {}
  @Get('cadastros/:tipo/:id') cadastro(
    @Param('tipo', new ParseEnumPipe(TipoCadastro)) tipo: TipoCadastro,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.cadastro(tipo, id);
  }
  @Get('auditoria') historico(
    @Query() query: ConsultarAuditoriaDto,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.service.historico(req.user.sub, query);
  }
  @Patch('cadastros/:tipo/:id/situacao')
  async situacao(
    @Param('tipo', new ParseEnumPipe(TipoCadastro)) tipo: TipoCadastro,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: SituacaoCadastroDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      return await this.service.situacao(tipo, id, body, req.user.sub, {
        requireKey: true,
        key,
      });
    } catch (error: unknown) {
      if (error instanceof RejectedIntention && error.replayed)
        res.setHeader('Idempotency-Replayed', 'true');
      if (error instanceof IdempotentReplay) {
        res.setHeader('Idempotency-Replayed', 'true');
        return error.snapshot;
      }
      throw error;
    }
  }
  @Patch('cadastros/:tipo/:id/exclusao-definitiva')
  async excluirDefinitivamente(
    @Param('tipo', new ParseEnumPipe(TipoCadastro)) tipo: TipoCadastro,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ExcluirCadastroDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      return await this.service.excluirDefinitivamente(
        tipo,
        id,
        body,
        req.user.sub,
        { requireKey: true, key },
      );
    } catch (error: unknown) {
      if (error instanceof RejectedIntention && error.replayed)
        res.setHeader('Idempotency-Replayed', 'true');
      if (error instanceof IdempotentReplay) {
        res.setHeader('Idempotency-Replayed', 'true');
        return error.snapshot;
      }
      throw error;
    }
  }
  @Get(':tipo/:id/resumo') resumo(
    @Param('tipo', new ParseEnumPipe(TipoOperacaoGestao)) tipo: TipoOperacaoGestao,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.service.resumo(tipo === TipoOperacaoGestao.VENDAS ? 'VENDA' : 'COMPRA', id, req.user.sub);
  }
  @Patch(':tipo/:id/encerrar-saldo')
  async encerrarSaldo(
    @Param('tipo', new ParseEnumPipe(TipoOperacaoGestao)) tipo: TipoOperacaoGestao,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: EncerrarSaldoDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      return await this.service.encerrarSaldo(tipo === TipoOperacaoGestao.VENDAS ? 'VENDA' : 'COMPRA', id, body, req.user.sub, { requireKey: true, key });
    } catch (error: unknown) {
      if (error instanceof RejectedIntention && error.replayed) res.setHeader('Idempotency-Replayed', 'true');
      if (error instanceof IdempotentReplay) {
        res.setHeader('Idempotency-Replayed', 'true');
        return error.snapshot;
      }
      throw error;
    }
  }
}
