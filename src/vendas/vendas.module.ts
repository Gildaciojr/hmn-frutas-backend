import { Module } from '@nestjs/common';
import { VendasService } from './vendas.service';
import { VendasController } from './vendas.controller';
import { PrismaService } from '../prisma/prisma.service';
import { FreteTransportadorController, FreteTransportadorRelatorioController } from './frete-transportador.controller';
import { FreteTransportadorService } from './frete-transportador.service';

@Module({
  controllers: [VendasController, FreteTransportadorController, FreteTransportadorRelatorioController],
  providers: [VendasService, FreteTransportadorService, PrismaService],
  exports: [VendasService],
})
export class VendasModule {}
