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
  ConsultarHistoricoPagamentosDto,
  EstornarPagamentosDto,
  SimularEstornoDto,
} from './dto/estorno-pagamento.dto';
import { EstornoPagamentoService } from './estorno-pagamento.service';

@UseGuards(JwtAuthGuard)
@Controller('financeiro/pagamentos')
export class EstornoPagamentoController {
  constructor(private readonly estornos: EstornoPagamentoService) {}

  @Get('historico')
  historico(
    @Query() query: ConsultarHistoricoPagamentosDto,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.estornos
      .exigirProprietario(req.user.sub)
      .then(() => this.estornos.historico(query));
  }

  @Post('estorno/simular')
  simular(
    @Body() data: SimularEstornoDto,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.estornos.simular(data.pagamentoIds, req.user.sub);
  }

  @Get('estorno/:chave')
  consultar(
    @Param('chave') chave: string,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.estornos.consultar(chave, req.user.sub);
  }

  @Post('estorno')
  async estornar(
    @Body() data: EstornarPagamentosDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') chave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { operacao, repetida } = await this.estornos.estornar(
      data,
      { id: req.user.sub, nome: req.user.nome },
      chave,
    );
    if (repetida) res.setHeader('Idempotency-Replayed', 'true');
    return operacao;
  }
}
