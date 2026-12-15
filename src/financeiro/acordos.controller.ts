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
  BadRequestException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { TipoTransacao } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/auth.service';
import { IdempotentReplay } from '../common/utils/operational-intention';
import { RejectedIntention } from '../common/utils/intention-rejection';
import { AcordosService } from './acordos.service';
import {
  CriarAcordoDto,
  PagarAcordoDto,
  ReverterAcordoDto,
} from './dto/acordo-financeiro.dto';
@UseGuards(JwtAuthGuard)
@Controller('financeiro/acordos')
export class AcordosController {
  constructor(private readonly service: AcordosService) {}
  @Get()
  listar(
    @Query('tipo') tipo?: TipoTransacao,
    @Query('contraparteId') contraparteId?: string,
  ) {
    if (tipo && !Object.values(TipoTransacao).includes(tipo))
      throw new BadRequestException('Tipo financeiro inválido');
    return this.service.listar(tipo, contraparteId);
  }
  @Get('elegiveis')
  elegiveis(
    @Query('tipo') tipo: TipoTransacao,
    @Query('contraparteId') contraparteId: string,
  ) {
    if (!Object.values(TipoTransacao).includes(tipo) || !contraparteId)
      throw new BadRequestException('Informe tipo financeiro e pessoa');
    return this.service.elegiveis(tipo, contraparteId);
  }
  @Get(':id') obter(@Param('id') id: string) {
    return this.service.obter(id);
  }
  @Post()
  criar(
    @Body() data: CriarAcordoDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.command(
      () =>
        this.service.criar(
          data,
          { id: req.user.sub, nome: req.user.nome },
          { requireKey: true, key },
        ),
      res,
    );
  }
  @Post(':id/pagamentos')
  pagar(
    @Param('id') id: string,
    @Body() data: PagarAcordoDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.command(
      () =>
        this.service.pagar(id, data, req.user.sub, { requireKey: true, key }),
      res,
    );
  }
  @Post(':id/reversao')
  reverter(
    @Param('id') id: string,
    @Body() data: ReverterAcordoDto,
    @Req() req: Request & { user: JwtPayload },
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.command(
      () =>
        this.service.reverter(id, data, req.user.sub, {
          requireKey: true,
          key,
        }),
      res,
    );
  }
  private async command<T>(run: () => Promise<T>, res: Response) {
    try {
      return await run();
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
}
