import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { JwtPayload } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ArquivarOperacaoDto } from './dto/arquivo-operacao.dto';
import { ArquivoOperacaoService } from './arquivo-operacao.service';
import { TipoOperacaoGestao } from './gestao.controller';

@UseGuards(JwtAuthGuard)
@Controller('gestao')
export class ArquivoOperacaoController {
  constructor(private readonly arquivo: ArquivoOperacaoService) {}

  @Get(':tipo/:id/arquivo')
  estado(
    @Param('tipo', new ParseEnumPipe(TipoOperacaoGestao))
    tipo: TipoOperacaoGestao,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.arquivo.estado(
      tipo === TipoOperacaoGestao.VENDAS ? 'VENDA' : 'COMPRA',
      id,
    );
  }

  @Patch(':tipo/:id/arquivar')
  arquivar(
    @Param('tipo', new ParseEnumPipe(TipoOperacaoGestao))
    tipo: TipoOperacaoGestao,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() corpo: ArquivarOperacaoDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') chave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.executar('ARQUIVAR', tipo, id, corpo, req, chave, res);
  }

  @Patch(':tipo/:id/restaurar-visibilidade')
  restaurar(
    @Param('tipo', new ParseEnumPipe(TipoOperacaoGestao))
    tipo: TipoOperacaoGestao,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() corpo: ArquivarOperacaoDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') chave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.executar('RESTAURAR', tipo, id, corpo, req, chave, res);
  }

  private async executar(
    acao: 'ARQUIVAR' | 'RESTAURAR',
    tipo: TipoOperacaoGestao,
    id: string,
    corpo: ArquivarOperacaoDto,
    req: Request & { user: JwtPayload },
    chave: string | undefined,
    res: Response,
  ) {
    const { resultado, repetida } = await this.arquivo.executar(
      acao,
      tipo === TipoOperacaoGestao.VENDAS ? 'VENDA' : 'COMPRA',
      id,
      corpo.motivo,
      { id: req.user.sub, nome: req.user.nome },
      chave,
    );
    if (repetida) res.setHeader('Idempotency-Replayed', 'true');
    return resultado;
  }
}
