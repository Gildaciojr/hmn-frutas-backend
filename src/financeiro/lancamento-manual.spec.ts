import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { PrismaService } from '../prisma/prisma.service';
import { CreateTransacaoDto } from './dto/create-transacao.dto';
import type { FinanceiroService } from './financeiro.service';
import {
  impressaoLancamento,
  LancamentoManualService,
} from './lancamento-manual.service';

const CHAVE = '00000000-0000-4000-8000-0000000000e1';
const OUTRA = '00000000-0000-4000-8000-0000000000e2';
const ator = { id: 'ator-A', nome: 'Operador' };
const dados: CreateTransacaoDto = {
  tipo: 'SAIDA',
  valor: 1234.56,
  descricao: 'Frete',
};

interface Registro {
  id: string;
  entidadeId: string;
  depois: Prisma.JsonValue;
}

function cenario() {
  const auditoria = new Map<string, Registro>();
  const titulos: { id: string; valor: Prisma.Decimal }[] = [];
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    auditoriaOperacional: {
      findUnique: ({ where }: { where: { id: string } }) =>
        Promise.resolve(auditoria.get(where.id) ?? null),
      create: ({ data }: { data: Registro }) => {
        auditoria.set(data.id, data);
        return Promise.resolve(data);
      },
    },
    transacao: {
      findUniqueOrThrow: ({ where }: { where: { id: string } }) =>
        Promise.resolve(titulos.find((t) => t.id === where.id)),
    },
  };
  const prisma = {
    ...tx,
    $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as PrismaService;
  const financeiro = {
    createTransacaoManual: (data: CreateTransacaoDto) => {
      const titulo = {
        id: `t${titulos.length + 1}`,
        valor: new Prisma.Decimal(data.valor),
      };
      titulos.push(titulo);
      return Promise.resolve(titulo);
    },
  } as unknown as FinanceiroService;
  return {
    titulos,
    auditoria,
    prisma,
    service: new LancamentoManualService(prisma, financeiro),
  };
}

describe('Lançamento manual com identidade durável', () => {
  it('reenvio da mesma intenção devolve o título já criado', async () => {
    const { service, titulos } = cenario();
    const primeira = await service.registrar(dados, ator, CHAVE);
    const segunda = await service.registrar(
      { ...dados, descricao: ' Frete ' },
      ator,
      CHAVE.toUpperCase(),
    );
    expect(primeira.repetida).toBe(false);
    expect(segunda).toEqual({
      lancamento: primeira.lancamento,
      repetida: true,
    });
    expect(titulos).toHaveLength(1);
  });

  it('duas intenções com o mesmo valor são dois lançamentos legítimos', async () => {
    const { service, titulos } = cenario();
    await service.registrar(dados, ator, CHAVE);
    await service.registrar(dados, ator, OUTRA);
    await service.registrar(dados, { ...ator, id: 'ator-B' }, CHAVE);
    expect(titulos).toHaveLength(3);
  });

  it('mesma chave com outros dados é recusada e nada é criado', async () => {
    const { service, titulos } = cenario();
    await service.registrar(dados, ator, CHAVE);
    await expect(
      service.registrar({ ...dados, valor: 10 }, ator, CHAVE),
    ).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_PAYLOAD_MISMATCH' },
    });
    expect(titulos).toHaveLength(1);
  });

  it('corrida com a mesma chave devolve o título vencedor', async () => {
    const { service, prisma, titulos } = cenario();
    const vencedor = await service.registrar(dados, ator, CHAVE);
    jest.spyOn(prisma, '$transaction').mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('duplicada', {
        code: 'P2002',
        clientVersion: '7',
      }),
    );
    expect(await service.registrar(dados, ator, CHAVE)).toEqual({
      lancamento: vencedor.lancamento,
      repetida: true,
    });
    expect(titulos).toHaveLength(1);
  });

  it('exige identificação e permite conferir sem gravar', async () => {
    const { service, titulos } = cenario();
    await expect(
      service.registrar(dados, ator, undefined),
    ).rejects.toMatchObject({ status: 428 });
    await expect(service.registrar(dados, ator, 'x')).rejects.toMatchObject({
      status: 400,
    });
    expect(await service.consultar(CHAVE, ator.id)).toEqual({
      registrada: false,
      lancamento: null,
    });
    await service.registrar(dados, ator, CHAVE);
    expect((await service.consultar(CHAVE, ator.id)).registrada).toBe(true);
    expect((await service.consultar(CHAVE, 'ator-B')).registrada).toBe(false);
    expect(titulos).toHaveLength(1);
  });

  it('a impressão distingue tipo, valor e descrição', () => {
    const base = impressaoLancamento(dados);
    expect(impressaoLancamento({ ...dados, tipo: 'ENTRADA' })).not.toBe(base);
    expect(impressaoLancamento({ ...dados, valor: 1234.57 })).not.toBe(base);
    expect(impressaoLancamento({ ...dados, descricao: 'X' })).not.toBe(base);
  });

  it.each([
    [0.01, true],
    [15000.5, true],
    [0, false],
    [-1, false],
    [0.001, false],
    [10000000000, false],
  ])('DTO: valor %p aceito = %p', async (valor, aceito) => {
    const erros = await validate(
      plainToInstance(CreateTransacaoDto, { tipo: 'SAIDA', valor }),
    );
    expect(erros.length === 0).toBe(aceito);
  });
});
