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
  ConsultarContrapartesDto,
  ConsultarTitulosDto,
  RegistrarPagamentosSelecionadosDto,
} from './dto/pagamentos-selecionados.dto';
import { BuscaFinanceiraService } from './busca-financeira.service';
import { PagamentosSelecionadosService } from './pagamentos-selecionados.service';

@UseGuards(JwtAuthGuard)
@Controller('financeiro')
export class PagamentosSelecionadosController {
  constructor(
    private readonly pagamentos: PagamentosSelecionadosService,
    private readonly busca: BuscaFinanceiraService,
  ) {}

  @Get('contrapartes')
  contrapartes(@Query() query: ConsultarContrapartesDto) {
    return this.busca.contrapartes(query);
  }

  @Get('titulos')
  titulos(@Query() query: ConsultarTitulosDto) {
    return this.busca.titulos(query);
  }

  @Get('pagamentos-selecionados/:chave')
  consultar(
    @Param('chave') chave: string,
    @Req() req: Request & { user: JwtPayload },
  ) {
    return this.pagamentos.consultar(chave, req.user.sub);
  }

  @Post('pagamentos-selecionados')
  async registrar(
    @Body() data: RegistrarPagamentosSelecionadosDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') chave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { operacao, repetida } = await this.pagamentos.registrar(
      data,
      { id: req.user.sub, nome: req.user.nome },
      chave,
    );
    if (repetida) res.setHeader('Idempotency-Replayed', 'true');
    return operacao;
  }
}
