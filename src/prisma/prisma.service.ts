import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    super({
      adapter: new PrismaPg({
        connectionString: process.env.DATABASE_URL!,
      }),
      // Transações interativas: espera por conexão 5 s e execução 15 s (padrão do Prisma: 2 s / 5 s).
      // O limite de 15 s fica abaixo do timeout das mutações no frontend (45 s, com até 3 tentativas
      // de serialização que falham rápido), de modo que o cliente nunca desiste antes do servidor.
      transactionOptions: { maxWait: 5000, timeout: 15000 },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }
}
