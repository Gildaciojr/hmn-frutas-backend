import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { EstoqueService } from './estoque.service';

interface Operacao {
  cancelada: boolean;
  mantemFisico: boolean;
  peso: number;
  valor: number;
  frutas: number;
}
interface Filtro {
  where: { OR?: unknown[] };
}

/** Aplica o filtro recebido: com OR a consulta é física; sem OR é comercial. */
function agregar(operacoes: Operacao[], { where }: Filtro) {
  const linhas = operacoes.filter(
    (o) => !o.cancelada || (where.OR !== undefined && o.mantemFisico),
  );
  const soma = (campo: 'peso' | 'valor' | 'frutas') =>
    linhas.reduce((total, o) => total + o[campo], 0);
  return Promise.resolve({
    _count: linhas.length,
    _sum: {
      kgBruto: soma('peso'),
      pesoBruto: soma('peso'),
      kgLiquido: soma('peso'),
      pesoLiquido: soma('peso'),
      valorTotal: new Prisma.Decimal(soma('valor')),
      quantidadeFrutas: soma('frutas'),
      mediaFruta: new Prisma.Decimal(10 * linhas.length),
    },
  });
}

describe('resumo de estoque com operações canceladas (CC-01)', () => {
  it('mantém o peso físico e retira os valores comerciais', async () => {
    const normal = { cancelada: false, mantemFisico: false };
    const mantida = { cancelada: true, mantemFisico: true };
    const compras = [
      { ...normal, peso: 1000, valor: 500, frutas: 100 },
      { ...mantida, peso: 300, valor: 150, frutas: 30 },
      {
        cancelada: true,
        mantemFisico: false,
        peso: 70,
        valor: 35,
        frutas: 7,
      },
    ];
    const vendas = [
      { ...normal, peso: 400, valor: 800, frutas: 40 },
      { ...mantida, peso: 200, valor: 400, frutas: 20 },
    ];
    const tx = {
      $queryRaw: () => Promise.resolve([{ balance: '700', loss: '0' }]),
      compra: {
        aggregate: (f: Filtro) => agregar(compras, f),
        findMany: () => Promise.resolve([]),
      },
      venda: {
        aggregate: (f: Filtro) => agregar(vendas, f),
        findMany: () => Promise.resolve([]),
      },
      perdaEstoque: {
        findMany: () => Promise.resolve([]),
      },
    };
    const service = new EstoqueService({
      $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
    } as unknown as PrismaService);
    expect(await service.getResumoEstoque()).toMatchObject({
      totalKgComprado: 1300,
      totalKgVendido: 600,
      valorComprado: 500,
      valorVendido: 800,
      lucro: 300,
      totalCompras: 1,
      totalVendas: 1,
      totalFrutasCompradas: 100,
      totalFrutasVendidas: 40,
      mediaFrutaGeral: 10,
    });
  });
});
