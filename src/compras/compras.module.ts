import { GestaoModule } from '../gestao/gestao.module';
import { Module } from '@nestjs/common';

import { ComprasService } from './compras.service';

import { ComprasController } from './compras.controller';

import { PrismaService } from '../prisma/prisma.service';

@Module({
  imports: [GestaoModule],
  controllers: [ComprasController],

  providers: [ComprasService, PrismaService],

  exports: [ComprasService],
})
export class ComprasModule {}
