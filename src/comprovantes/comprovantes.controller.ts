import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { JwtPayload } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CentralComprovantesService } from './central.service';
import {
  ComprovantesService,
  type PdfComprovante,
} from './comprovantes.service';
import { ConsultarCentralDto, EmitirComprovanteDto } from './dto';

type Autenticado = Request & { user: JwtPayload };

/** Somente leitura: não há rota de gravação. Quem registra pagamentos também emite o comprovante. */
@UseGuards(JwtAuthGuard)
@Controller('financeiro/comprovantes')
export class ComprovantesController {
  constructor(
    private readonly comprovantes: ComprovantesService,
    private readonly central: CentralComprovantesService,
  ) {}

  @Get()
  listar(@Query() filtros: ConsultarCentralDto, @Req() req: Autenticado) {
    return this.central.listar(filtros, req.user.sub);
  }

  @Get(':pagamentoId')
  consultar(
    @Param('pagamentoId', new ParseUUIDPipe({ version: undefined })) id: string,
    @Req() req: Autenticado,
  ) {
    return this.comprovantes.consultar(id, req.user.sub);
  }

  @Get(':pagamentoId/pdf')
  async emitir(
    @Param('pagamentoId', new ParseUUIDPipe({ version: undefined })) id: string,
    @Query() opcoes: EmitirComprovanteDto,
    @Req() req: Autenticado,
    @Res() res: Response,
  ): Promise<void> {
    this.enviar(res, await this.comprovantes.emitir(id, req.user.sub, opcoes));
  }

  @Get(':pagamentoId/estorno/pdf')
  async emitirEstorno(
    @Param('pagamentoId', new ParseUUIDPipe({ version: undefined })) id: string,
    @Req() req: Autenticado,
    @Res() res: Response,
  ): Promise<void> {
    this.enviar(res, await this.comprovantes.emitirEstorno(id, req.user.sub));
  }

  private enviar(res: Response, { buffer, nomeArquivo }: PdfComprovante): void {
    res.set({
      'Content-Type': 'application/pdf',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `inline; filename=${nomeArquivo}`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }
}
