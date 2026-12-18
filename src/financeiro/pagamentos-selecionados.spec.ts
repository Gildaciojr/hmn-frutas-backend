import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { padraoContem, termosDaBusca } from './busca-financeira.service';
import { RegistrarPagamentosSelecionadosDto } from './dto/pagamentos-selecionados.dto';
import type { FinanceiroService } from './financeiro.service';
import {
  impressaoPagamento,
  operacaoPagamentoId,
  PagamentosSelecionadosService,
} from './pagamentos-selecionados.service';
import type { PrismaService } from '../prisma/prisma.service';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const PESSOA = '00000000-0000-4000-8000-0000000000f1';
const CHAVE = '00000000-0000-4000-8000-0000000000e1';
const VERSAO = '2026-12-18T10:00:00.000Z';
const ator = { id: '00000000-0000-4000-8000-0000000000d1', nome: 'Operador' };

interface TituloFixture {
  id: string;
  revisao: number;
  updatedAt: Date;
  tipo: string;
  fornecedorId: string;
  clienteId: string | null;
  compraId: string | null;
  vendaId: string | null;
  descricao: string;
  acordoOrigemId: string | null;
  substituidaPorAcordoId: string | null;
  statusFinanceiro: string;
  valorRestante: Prisma.Decimal;
}
const titulo = (
  id: string,
  saldo: number,
  extra: Partial<TituloFixture> = {},
): TituloFixture => ({
  id,
  revisao: 0,
  updatedAt: new Date(VERSAO),
  tipo: 'SAIDA',
  fornecedorId: PESSOA,
  clienteId: null,
  compraId: null,
  vendaId: null,
  descricao: 'Carga ' + id.slice(-1),
  acordoOrigemId: null,
  substituidaPorAcordoId: null,
  statusFinanceiro: 'PENDENTE',
  valorRestante: new Prisma.Decimal(saldo),
  ...extra,
});

function cenario(titulos: TituloFixture[]) {
  const auditoria = new Map<string, { depois: Prisma.JsonValue }>();
  const pagos: { id: string; valor: number }[] = [];
  const tx = {
    $queryRaw: jest.fn(() => Promise.resolve([])),
    $executeRaw: jest.fn(() => Promise.resolve(0)),
    fornecedor: {
      findUnique: () => Promise.resolve({ nome: 'José', sobrenome: 'Silva' }),
    },
    cliente: { findUnique: () => Promise.resolve({ nome: 'Cliente' }) },
    compra: { findMany: () => Promise.resolve([]) },
    venda: { findMany: () => Promise.resolve([]) },
    transacao: {
      findMany: ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(titulos.filter((t) => where.id.in.includes(t.id))),
    },
    auditoriaOperacional: {
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(auditoria.get(where.id) ?? null),
      create: ({ data }: { data: { id: string; depois: Prisma.JsonValue } }) => {
        auditoria.set(data.id, data);
        return Promise.resolve(data);
      },
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (acao: (db: typeof tx) => Promise<unknown>) => {
      const antes = pagos.length;
      try {
        return await acao(tx);
      } catch (erro: unknown) {
        pagos.length = antes;
        throw erro;
      }
    },
  };
  const applyPayment = jest.fn(
    (_tx: unknown, alvo: TituloFixture, data: { valor: number }) => {
      if (alvo.statusFinanceiro === 'BAIXADO')
        return Promise.reject(new ConflictException('Saldo encerrado'));
      pagos.push({ id: alvo.id, valor: data.valor });
      const restante = alvo.valorRestante.sub(data.valor);
      return Promise.resolve({
        ...alvo,
        valorRestante: restante,
        statusFinanceiro: restante.isZero() ? 'PAGO' : 'PARCIAL',
        pagamentoRegistrado: {
          id: 'p' + pagos.length,
          valor: new Prisma.Decimal(data.valor),
        },
      });
    },
  );
  const service = new PagamentosSelecionadosService(
    prisma as unknown as PrismaService,
    { applyPayment } as unknown as FinanceiroService,
  );
  return { service, pagos, applyPayment, auditoria };
}

const corpo = (
  itens: [string, number][],
  extra: Record<string, unknown> = {},
): RegistrarPagamentosSelecionadosDto =>
  plainToInstance(RegistrarPagamentosSelecionadosDto, {
    tipo: 'SAIDA',
    contraparteId: PESSOA,
    itens: itens.map(([transacaoId, valor]) => ({
      transacaoId,
      revisao: 0,
      updatedAt: VERSAO,
      valor,
    })),
    formaPagamento: 'PIX',
    pagoEm: '2026-12-18T09:00:00-03:00',
    confirmacao: true,
    ...extra,
  });

describe('pagamento por seleção explícita', () => {
  const tres = () => [titulo(A, 10000), titulo(B, 15000), titulo(C, 20000)];

  it('paga somente a carga marcada', async () => {
    const f = cenario(tres());
    const { operacao } = await f.service.registrar(
      corpo([[A, 10000]]),
      ator,
      CHAVE,
    );
    expect(f.pagos).toEqual([{ id: A, valor: 10000 }]);
    expect(operacao).toMatchObject({
      total: '10000.00',
      contraparte: 'José Silva',
      itens: [{ saldoAnterior: '10000.00', saldoRestante: '0.00' }],
    });
  });

  it('usa o valor informado em cada carga, inclusive não consecutivas', async () => {
    const f = cenario(tres());
    const { operacao } = await f.service.registrar(
      corpo([
        [C, 8000],
        [A, 4000],
      ]),
      ator,
      CHAVE,
    );
    expect(f.pagos).toEqual([
      { id: C, valor: 8000 },
      { id: A, valor: 4000 },
    ]);
    expect(operacao.total).toBe('12000.00');
  });

  it('a mesma chave devolve o resultado original e recusa dados diferentes', async () => {
    const f = cenario(tres());
    const primeira = await f.service.registrar(corpo([[A, 100]]), ator, CHAVE);
    const segunda = await f.service.registrar(corpo([[A, 100]]), ator, CHAVE);
    expect(segunda).toEqual({ operacao: primeira.operacao, repetida: true });
    expect(f.pagos).toHaveLength(1);
    await expect(
      f.service.registrar(corpo([[A, 200]]), ator, CHAVE),
    ).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_PAYLOAD_MISMATCH' },
    });
    expect(await f.service.consultar(CHAVE, ator.id)).toEqual({
      registrada: true,
      operacao: primeira.operacao,
    });
    expect((await f.service.consultar(CHAVE, PESSOA)).registrada).toBe(false);
  });

  it.each([
    ['acima do saldo', tres(), { valor: 15000.01 }, /acima do saldo/],
    ['de outro fornecedor', [titulo(A, 1), titulo(B, 9, { fornecedorId: C })], {}, /outro fornecedor/],
    ['recebimento misturado', [titulo(A, 1), titulo(B, 9, { tipo: 'ENTRADA' })], {}, /misturar/],
    ['em acordo', [titulo(A, 1), titulo(B, 9, { substituidaPorAcordoId: C })], {}, /acordo/],
    ['alterada por outro operador', [titulo(A, 1), titulo(B, 9, { revisao: 1 })], {}, /mudou/],
    ['inexistente', [titulo(A, 1)], {}, /não encontrado/],
  ])('recusa a seleção inteira quando há carga %s', async (_n, titulos, extra, mensagem) => {
    const f = cenario(titulos);
    const valorB = 'valor' in extra ? extra.valor : 1;
    await expect(
      f.service.registrar(corpo([[A, 1], [B, valorB ?? 1]]), ator, CHAVE),
    ).rejects.toThrow(mensagem);
    expect(f.applyPayment).not.toHaveBeenCalled();
    expect(f.auditoria.size).toBe(0);
  });

  it('desfaz os pagamentos anteriores quando um item falha no meio', async () => {
    const f = cenario([titulo(A, 10), titulo(B, 10, { statusFinanceiro: 'BAIXADO' })]);
    await expect(
      f.service.registrar(corpo([[A, 5], [B, 5]]), ator, CHAVE),
    ).rejects.toThrow('Saldo encerrado');
    expect(f.pagos).toHaveLength(0);
    expect(f.auditoria.size).toBe(0);
  });

  it('exige chave e recusa carga repetida', async () => {
    const f = cenario(tres());
    await expect(
      f.service.registrar(corpo([[A, 1]]), ator, undefined),
    ).rejects.toMatchObject({ status: 428 });
    await expect(
      f.service.registrar(corpo([[A, 1], [A, 2]]), ator, CHAVE),
    ).rejects.toThrow(/repetida/);
  });

  it('valida o contrato: seleção, valores e confirmação', async () => {
    const opcoes = { whitelist: true, forbidNonWhitelisted: true };
    expect(await validate(corpo([[A, 10.5]]), opcoes)).toHaveLength(0);
    for (const invalido of [
      corpo([]),
      corpo([[A, 0]]),
      corpo([[A, -1]]),
      corpo([[A, 1.001]]),
      corpo([[A, 1]], { confirmacao: false }),
      corpo([[A, 1]], { valor: 5000 }),
    ])
      expect((await validate(invalido, opcoes)).length).toBeGreaterThan(0);
  });

  it('identidade depende do operador e a impressão ignora a ordem das cargas', () => {
    expect(operacaoPagamentoId(A, CHAVE)).not.toBe(operacaoPagamentoId(B, CHAVE));
    expect(impressaoPagamento(corpo([[A, 1], [B, 2]]))).toBe(
      impressaoPagamento(corpo([[B, 2], [A, 1]])),
    );
    expect(impressaoPagamento(corpo([[A, 1]]))).not.toBe(
      impressaoPagamento(corpo([[A, 2]])),
    );
  });
});

describe('busca financeira', () => {
  it('ignora acentos e caixa e trata curingas como texto', () => {
    expect(termosDaBusca('  JOÃO  Conceição ')).toEqual(['joao', 'conceicao']);
    expect(termosDaBusca(undefined)).toEqual([]);
    expect(padraoContem('50%_x')).toBe('%50\\%\\_x%');
  });
});
