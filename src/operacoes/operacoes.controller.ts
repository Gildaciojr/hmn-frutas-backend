import { Body, Controller, Headers, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/auth.service';
import { RejectedIntention } from '../common/utils/intention-rejection';
import { IdempotentReplay } from '../common/utils/operational-intention';
import { CreateCompraVendaDto } from './create-compra-venda.dto';
import { OperacoesService } from './operacoes.service';

@UseGuards(JwtAuthGuard)
@Controller('operacoes')
export class OperacoesController {
  constructor(private readonly service: OperacoesService) {}

  @Post('compra-venda')
  async compraVenda(
    @Body() body: CreateCompraVendaDto,
    @Req() req: Request,
    @Headers('idempotency-key') key?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const usuario = req.user as JwtPayload;
    try {
      return await this.service.criarCompraVenda(body, { id: usuario.sub, nome: usuario.nome }, { requireKey: true, key });
    } catch (error: unknown) {
      if (error instanceof RejectedIntention && error.replayed) response?.setHeader('Idempotency-Replayed', 'true');
      if (error instanceof IdempotentReplay) { response?.setHeader('Idempotency-Replayed', 'true'); return error.snapshot; }
      throw error;
    }
  }
}
