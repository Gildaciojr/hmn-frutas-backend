import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CentralComprovantesService } from './central.service';
import { ComprovantesController } from './comprovantes.controller';
import { ComprovantesService } from './comprovantes.service';

@Module({
  imports: [PrismaModule],
  controllers: [ComprovantesController],
  providers: [ComprovantesService, CentralComprovantesService],
})
export class ComprovantesModule {}
