import { Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

import { AlertasService } from './alertas.service';

@UseGuards(JwtAuthGuard)
@Controller('alertas')
export class AlertasController {
  constructor(private readonly alertasService: AlertasService) {}

  @Get()
  findAll(
    @Query('resolvido')
    resolvido?: string,

    @Query('lido')
    lido?: string,
  ) {
    return this.alertasService.findAll({
      resolvido: resolvido === undefined ? undefined : resolvido === 'true',

      lido: lido === undefined ? undefined : lido === 'true',
    });
  }

  @Patch(':id/lido')
  marcarComoLido(
    @Param('id')
    id: string,
  ) {
    return this.alertasService.marcarComoLido(id);
  }

  @Patch(':id/resolver')
  resolver(
    @Param('id')
    id: string,
  ) {
    return this.alertasService.resolver(id);
  }
}
