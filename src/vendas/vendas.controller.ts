import { RejectedIntention } from '../common/utils/intention-rejection';
import { UpdateVendaStatusDto, CancelarVendaDto } from './dto/operational-command.dto';
import { IdempotentReplay } from '../common/utils/operational-intention';
import type { Response } from 'express';
import {
  Body,
  Headers,
  Res,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../auth/jwt-auth.guard';

import type { JwtPayload } from '../auth/auth.service';

import type { Request } from 'express';

import { VendasService } from './vendas.service';

import { CreateVendaDto } from './dto/create-venda.dto';

import { SearchVendaDto } from './dto/search-venda.dto';

import { UpdateVendaDto } from './dto/update-venda.dto';

@UseGuards(JwtAuthGuard)
@Controller('vendas')
export class VendasController {
  constructor(private readonly vendasService: VendasService) {}

  ////////////////////////////////////////////////////////////
  // CREATE
  ////////////////////////////////////////////////////////////

  @Post()
  async create(
    @Body()
    data: CreateVendaDto,

    @Req()
    req: Request,
    @Headers('idempotency-key') key?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const usuario = req.user as JwtPayload;

    try { return await this.vendasService.create(data, {
      id: usuario.sub,
      nome: usuario.nome,
    }, { requireKey: true, key }); } catch (error: unknown) {
      if(error instanceof RejectedIntention && error.replayed) response?.setHeader('Idempotency-Replayed','true');
      if (error instanceof IdempotentReplay) { response?.setHeader('Idempotency-Replayed', 'true'); return error.snapshot; }
      throw error;
    }
  }

  ////////////////////////////////////////////////////////////
  // LIST
  ////////////////////////////////////////////////////////////

  @Get()
  findAll() {
    return this.vendasService.findAll();
  }

  ////////////////////////////////////////////////////////////
  // FIND BY CLIENTE
  ////////////////////////////////////////////////////////////

  @Get('search')
  search(@Query() filters: SearchVendaDto) {
    return this.vendasService.search(filters);
  }

  @Get('cliente/:id')
  findByCliente(
    @Param('id')
    id: string,
  ) {
    return this.vendasService.findByCliente(id);
  }

  ////////////////////////////////////////////////////////////
  // FIND PEDIDO
  ////////////////////////////////////////////////////////////

  @Get('pedido/:numero')
  findByPedido(
    @Param('numero')
    numero: string,
  ) {
    return this.vendasService.findByPedido(numero);
  }

  ////////////////////////////////////////////////////////////
  // FIND ROMANEIO
  ////////////////////////////////////////////////////////////

  @Get('romaneio/:numero')
  findByRomaneio(
    @Param('numero')
    numero: string,
  ) {
    return this.vendasService.findByRomaneio(numero);
  }

  ////////////////////////////////////////////////////////////
  // UPDATE
  ////////////////////////////////////////////////////////////

  @Patch(':id')
  update(
    @Param('id')
    id: string,

    @Body()
    body: UpdateVendaDto,
  ) {
    return this.vendasService.update(id, body, { requireVersion: true });
  }

  ////////////////////////////////////////////////////////////
  // FIND ONE
  ////////////////////////////////////////////////////////////

  @Get(':id')
  findOne(
    @Param('id')
    id: string,
  ) {
    return this.vendasService.findOne(id);
  }

  ////////////////////////////////////////////////////////////
  // STATUS PAGAMENTO
  ////////////////////////////////////////////////////////////

  @Patch(':id/pagamento')
  atualizarPagamento(
    @Param('id')
    id: string,

    @Body()
    body: {
      statusPagamento: 'PAGO' | 'PENDENTE' | 'PARCIAL';
    },
  ) {
    return this.vendasService.atualizarPagamento(id, body.statusPagamento);
  }

  ////////////////////////////////////////////////////////////
  // STATUS OPERACIONAL
  ////////////////////////////////////////////////////////////

  @Patch(':id/status')
  atualizarStatus(
    @Param('id')
    id: string,

    @Body()
    body: UpdateVendaStatusDto,
  ) {
    return this.vendasService.atualizarStatus(id, body.status, body.versaoEsperada, { requireVersion: true });
  }

  ////////////////////////////////////////////////////////////
  // CANCELAMENTO
  ////////////////////////////////////////////////////////////

  @Patch(':id/cancelar')
  cancelarVenda(
    @Param('id')
    id: string,

    @Body()
    body: CancelarVendaDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({passthrough:true}) res: Response,
  ) {
    return this.cancelarComIntencao(id, body, key, res);
  }
  private async cancelarComIntencao(id:string,body:CancelarVendaDto,key:string|undefined,res:Response){
    try{return await this.vendasService.cancelarVenda(id,body.motivo,body.versaoEsperada,{requireVersion:true},{requireKey:true,key},{retorno:body.retornoEstoque,saldo:body.saldoFinanceiro});}catch(error:unknown){if(error instanceof RejectedIntention&&error.replayed)res.setHeader('Idempotency-Replayed','true');if(error instanceof IdempotentReplay){res.setHeader('Idempotency-Replayed','true');return error.snapshot;}throw error;}
  }
}
