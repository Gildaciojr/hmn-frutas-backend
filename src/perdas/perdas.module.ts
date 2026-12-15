import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PerdasController } from './perdas.controller';
import { PerdasService } from './perdas.service';

@Module({ imports: [PrismaModule], controllers: [PerdasController], providers: [PerdasService] })
export class PerdasModule {}
