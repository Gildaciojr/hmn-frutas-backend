import { GestaoService } from '../gestao/gestao.service';
import { CancelarCompraDto } from '../gestao/gestao.dto';
import { RejectedIntention } from '../common/utils/intention-rejection';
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

import { ComprasService } from './compras.service';

import { JwtAuthGuard } from '../auth/jwt-auth.guard';

import type { JwtPayload } from '../auth/auth.service';

import type { Request } from 'express';

import { CreateCompraDto } from './dto/create-compra.dto';

import { SearchCompraDto } from './dto/search-compra.dto';

import { UpdateCompraDto } from './dto/update-compra.dto';

@UseGuards(JwtAuthGuard)
@Controller('compras')
export class ComprasController {
  constructor(private readonly service: ComprasService, private readonly gestao: GestaoService) {}

  ////////////////////////////////////////////////////////////
  // CREATE
  ////////////////////////////////////////////////////////////

  @Post()
  async create(
    @Body()
    body: CreateCompraDto,

    @Req()
    req: Request,
    @Headers('idempotency-key') key?: string,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const usuario = req.user as JwtPayload;

    try { return await this.service.create(body, {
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
    return this.service.findAll();
  }

  ////////////////////////////////////////////////////////////
  // SEARCH
  ////////////////////////////////////////////////////////////

  @Get('search')
  search(
    @Query()
    query: SearchCompraDto,
  ) {
    return this.service.search(query);
  }

  ////////////////////////////////////////////////////////////
  // FIND CLIENTE
  ////////////////////////////////////////////////////////////

  @Get('cliente/:id')
  findByCliente(
    @Param('id')
    id: string,
  ) {
    return this.service.findByCliente(id);
  }

  ////////////////////////////////////////////////////////////
  // FIND FORNECEDOR
  ////////////////////////////////////////////////////////////

  @Get('fornecedor/:id')
  findByFornecedor(
    @Param('id')
    id: string,
  ) {
    return this.service.findByFornecedor(id);
  }

  ////////////////////////////////////////////////////////////
  // ORIGEM VENDA POR PLACA
  ////////////////////////////////////////////////////////////

  @Get('origem')
  buscarOrigemPorPlaca(
    @Query('placa')
    placa: string,
  ) {
    return this.service.buscarOrigemPorPlaca(placa);
  }

  ////////////////////////////////////////////////////////////
  // UPDATE
  ////////////////////////////////////////////////////////////

  @Patch(':id')
  update(
    @Param('id')
    id: string,

    @Body()
    body: UpdateCompraDto,
  ) {
    return this.service.update(id, body, { requireVersion: true });
  }

  ////////////////////////////////////////////////////////////
  // FIND ONE
  ////////////////////////////////////////////////////////////

  @Get(':id')
  findOne(
    @Param('id')
    id: string,
  ) {
    return this.service.findOne(id);
  }
  @Patch(':id/cancelar')
  async cancelar(@Param('id')id:string,@Body()body:CancelarCompraDto,@Req()req:Request & {user:JwtPayload},@Headers('idempotency-key')key:string|undefined,@Res({passthrough:true})res:Response){
    try{return await this.gestao.cancelarCompra(id,body,req.user.sub,{requireKey:true,key});}catch(error:unknown){if(error instanceof RejectedIntention&&error.replayed)res.setHeader('Idempotency-Replayed','true');if(error instanceof IdempotentReplay){res.setHeader('Idempotency-Replayed','true');return error.snapshot;}throw error;}
  }

}
