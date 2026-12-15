import {
  Body,
  Controller,
  Query,
  Get,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import type { Request, Response } from 'express';

import type { JwtPayload } from '../auth/auth.service';

import { JwtAuthGuard } from '../auth/jwt-auth.guard';

import { FornecedoresService } from './fornecedores.service';

import { CreateFornecedorDto } from './dto/create-fornecedor.dto';
import { UpdateFornecedorDto } from './dto/update-fornecedor.dto';

import { CreateFazendaDto } from './dto/create-fazenda.dto';
import { UpdateFazendaDto } from './dto/update-fazenda.dto';

@UseGuards(JwtAuthGuard)
@Controller('fornecedores')
export class FornecedoresController {
  constructor(private readonly service: FornecedoresService) {}

  ////////////////////////////////////////////////////////////
  // CREATE FORNECEDOR
  ////////////////////////////////////////////////////////////

  @Post()
  create(
    @Body()
    body: CreateFornecedorDto,
  ) {
    return this.service.create(body);
  }

  ////////////////////////////////////////////////////////////
  // UPDATE FORNECEDOR
  ////////////////////////////////////////////////////////////

  @Patch(':id')
  update(
    @Param('id')
    id: string,

    @Body()
    body: UpdateFornecedorDto,
  ) {
    return this.service.update(id, body);
  }

  ////////////////////////////////////////////////////////////
  // LIST
  ////////////////////////////////////////////////////////////

  @Get()
  findAll(@Query('situacao') situacao?: string) {
    return this.service.findAll(situacao);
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

  ////////////////////////////////////////////////////////////
  // RESUMO COMPLETO
  ////////////////////////////////////////////////////////////

  @Get(':id/resumo')
  resumoCompleto(
    @Param('id')
    id: string,
  ) {
    return this.service.resumoCompleto(id);
  }

  ////////////////////////////////////////////////////////////
  // HISTÓRICO COMPLETO
  ////////////////////////////////////////////////////////////

  @Get(':id/historico')
  historicoCompleto(
    @Param('id')
    id: string,
  ) {
    return this.service.historicoCompleto(id);
  }

  ////////////////////////////////////////////////////////////
  // PDF FORNECEDOR
  ////////////////////////////////////////////////////////////

  @Get(':id/relatorio-pdf')
  async gerarPdfFornecedor(
    @Param('id')
    id: string,

    @Req()
    request: Request & {
      user: JwtPayload;
    },

    @Res()
    response: Response,
  ): Promise<void> {
    const pdfBuffer = await this.service.gerarPdfFornecedor(
      id,
      request.user.nome,
    );

    response.set({
      'Content-Type': 'application/pdf',
      'Cache-Control': 'private, no-store',

      'Content-Disposition': `inline; filename=HMN-FORNECEDOR-${id}.pdf`,

      'Content-Length': pdfBuffer.length,
    });

    response.end(pdfBuffer);
  }

  ////////////////////////////////////////////////////////////
  // CREATE FAZENDA
  ////////////////////////////////////////////////////////////

  @Post(':id/fazendas')
  createFazenda(
    @Param('id')
    fornecedorId: string,

    @Body()
    body: CreateFazendaDto,
  ) {
    return this.service.createFazenda(fornecedorId, body);
  }

  ////////////////////////////////////////////////////////////
  // LIST FAZENDAS
  ////////////////////////////////////////////////////////////

  @Get(':id/fazendas')
  fazendasFornecedor(
    @Param('id')
    fornecedorId: string,
    @Query('situacao') situacao?: string,
  ) {
    return this.service.fazendasFornecedor(fornecedorId, situacao);
  }

  ////////////////////////////////////////////////////////////
  // UPDATE FAZENDA
  ////////////////////////////////////////////////////////////

  @Patch('fazendas/:id')
  updateFazenda(
    @Param('id')
    id: string,

    @Body()
    body: UpdateFazendaDto,
  ) {
    return this.service.updateFazenda(id, body);
  }
}
