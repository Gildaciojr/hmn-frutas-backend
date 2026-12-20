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
import type { Request, Response } from 'express';
import type { JwtPayload } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  EstornarFreteTransportadorDto,
  PagarFreteTransportadorDto,
} from './dto/frete-transportador.dto';
import { FreteTransportadorService } from './frete-transportador.service';

type Autenticada = Request & { user: JwtPayload };

@UseGuards(JwtAuthGuard)
@Controller('vendas/:vendaId/frete')
export class FreteTransportadorController {
  constructor(private readonly frete: FreteTransportadorService) {}

  @Get()
  resumo(@Param('vendaId') vendaId: string) {
    return this.frete.resumo(vendaId);
  }

  @Post('pagamentos')
  async pagar(
    @Param('vendaId') vendaId: string,
    @Body() data: PagarFreteTransportadorDto,
    @Req() req: Autenticada,
    @Headers('idempotency-key') chave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { resumo, repetida } = await this.frete.registrar(
      vendaId,
      data,
      { id: req.user.sub, nome: req.user.nome },
      chave,
    );
    if (repetida) res.setHeader('Idempotency-Replayed', 'true');
    return resumo;
  }

  @Post('pagamentos/:despesaId/estorno')
  async estornar(
    @Param('vendaId') vendaId: string,
    @Param('despesaId') despesaId: string,
    @Body() data: EstornarFreteTransportadorDto,
    @Req() req: Autenticada,
    @Headers('idempotency-key') chave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { resumo, repetida } = await this.frete.estornar(
      vendaId,
      despesaId,
      data,
      { id: req.user.sub, nome: req.user.nome },
      chave,
    );
    if (repetida) res.setHeader('Idempotency-Replayed', 'true');
    return resumo;
  }
}

@UseGuards(JwtAuthGuard)
@Controller('financeiro/frete-transportador')
export class FreteTransportadorRelatorioController {
  constructor(private readonly frete: FreteTransportadorService) {}

  @Get()
  relatorio(
    @Query('pendentes') pendentes?: string,
    @Query('busca') busca?: string,
  ) {
    return this.frete.relatorio({
      somentePendentes: pendentes === 'true',
      busca,
    });
  }
}
