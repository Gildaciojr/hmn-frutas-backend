import { Module } from '@nestjs/common';
import { ComprasModule } from '../compras/compras.module';
import { VendasModule } from '../vendas/vendas.module';
import { PrismaService } from '../prisma/prisma.service';
import { OperacoesController } from './operacoes.controller';
import { OperacoesService } from './operacoes.service';

@Module({
  imports: [ComprasModule, VendasModule],
  controllers: [OperacoesController],
  providers: [OperacoesService, PrismaService],
})
export class OperacoesModule {}
