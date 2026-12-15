import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CargasController } from './cargas.controller';
import { CargasService } from './cargas.service';
@Module({
  imports: [PrismaModule],
  controllers: [CargasController],
  providers: [CargasService],
})
export class CargasModule {}
