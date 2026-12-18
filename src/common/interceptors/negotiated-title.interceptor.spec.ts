import { of, lastValueFrom } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { NegotiatedTitleInterceptor } from './negotiated-title.interceptor';
import type { PrismaService } from '../../prisma/prisma.service';

describe('NegotiatedTitleInterceptor com respostas muito grandes', () => {
  it('consulta os vínculos em lotes, sem estourar o limite de parâmetros do banco', async () => {
    const chamadas: number[] = [];
    const prisma = {
      acordoTitulo: {
        findMany: (args: {
          where: { OR: { transacaoId: { in: string[] } }[] };
        }) => {
          chamadas.push(args.where.OR[0].transacaoId.in.length);
          return Promise.resolve([]);
        },
      },
    } as unknown as PrismaService;
    const itens = Array.from({ length: 12_000 }, (_, i) => ({ id: `id-${i}` }));
    const contexto = {
      switchToHttp: () => ({ getRequest: () => ({ method: 'GET' }) }),
    } as unknown as ExecutionContext;
    const proximo: CallHandler = { handle: () => of(itens) };
    const resposta = await lastValueFrom(
      new NegotiatedTitleInterceptor(prisma).intercept(contexto, proximo),
    );
    expect(Array.isArray(resposta)).toBe(true);
    expect(chamadas.length).toBeGreaterThan(1);
    expect(Math.max(...chamadas) * 3).toBeLessThan(32_767);
    expect(chamadas.reduce((a, b) => a + b, 0)).toBe(12_000);
  });
});
