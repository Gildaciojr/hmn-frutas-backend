import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { PrismaService } from '../prisma/prisma.service';
import { ExcluirCadastroDto, TipoCadastro } from './gestao.dto';
import { GestaoService } from './gestao.service';

const ID = '00000000-0000-4000-8000-0000000000c1';
const CHAVE = '00000000-0000-4000-8000-0000000000c2';
const updatedAt = new Date('2026-12-18T12:00:00.000Z');
const dados: ExcluirCadastroDto = {
  motivo: 'Cadastro repetido',
  confirmacao: true,
  updatedAtEsperado: updatedAt.toISOString(),
};

function cenario({
  papel = 'ADMIN',
  vinculo = null as string | null,
  existe = true,
} = {}) {
  const apagar = jest.fn(() => Promise.resolve({ count: 1 }));
  const intencoes: { resposta: unknown; rejeitada?: boolean }[] = [];
  const tabela = {
    findUnique: () =>
      Promise.resolve(existe ? { id: ID, nome: 'Cadastro', updatedAt } : null),
    deleteMany: apagar,
  };
  const tx = {
    $executeRaw: () => Promise.resolve(0),
    // Serve o saldo de estoque, a trava da linha e a regra de vínculos do banco.
    $queryRaw: () => Promise.resolve([{ balance: '0', vinculo }]),
    cliente: tabela,
    fornecedor: tabela,
    intencaoOperacional: {
      findUnique: () => Promise.resolve(null),
      create: ({ data }: { data: (typeof intencoes)[number] }) => {
        intencoes.push(data);
        return Promise.resolve({ ...data, httpStatus: 409 });
      },
    },
  };
  const prisma = {
    user: { findUnique: () => Promise.resolve({ role: papel }) },
    $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as PrismaService;
  const excluir = (tipo: TipoCadastro, corpo = dados) =>
    new GestaoService(prisma).excluirDefinitivamente(tipo, ID, corpo, 'ator', {
      requireKey: true,
      key: CHAVE,
    });
  return { apagar, intencoes, excluir };
}

describe('exclusão definitiva de cadastro', () => {
  it.each([TipoCadastro.CLIENTE, TipoCadastro.FORNECEDOR])(
    'apaga %s sem vínculo e guarda o resultado da intenção',
    async (tipo) => {
      const c = cenario();
      const resposta = { id: ID, nome: 'Cadastro', excluido: true };
      await expect(c.excluir(tipo)).resolves.toEqual(resposta);
      expect(c.apagar).toHaveBeenCalledWith({ where: { id: ID, updatedAt } });
      expect(c.intencoes).toMatchObject([{ resposta }]);
    },
  );
  it.each(['VENDA', 'TITULO', 'ACORDO', 'AUDITORIA', 'FAZENDA'])(
    'com vínculo %s não apaga',
    async (vinculo) => {
      const c = cenario({ vinculo });
      await expect(c.excluir(TipoCadastro.FORNECEDOR)).rejects.toMatchObject({
        status: 409,
      });
      expect(c.apagar).not.toHaveBeenCalled();
      expect(c.intencoes).toMatchObject([{ rejeitada: true }]);
    },
  );
  it('somente o proprietário apaga, e fazenda nunca é apagada', async () => {
    const operador = cenario({ papel: 'USER' });
    await expect(operador.excluir(TipoCadastro.CLIENTE)).rejects.toMatchObject({
      status: 403,
    });
    const dono = cenario();
    await expect(dono.excluir(TipoCadastro.FAZENDA)).rejects.toMatchObject({
      status: 400,
    });
    expect(operador.apagar).not.toHaveBeenCalled();
    expect(dono.apagar).not.toHaveBeenCalled();
  });
  it('recusa cadastro alterado ou inexistente', async () => {
    const alterado = cenario();
    await expect(
      alterado.excluir(TipoCadastro.CLIENTE, {
        ...dados,
        updatedAtEsperado: '2026-12-18T11:00:00.000Z',
      }),
    ).rejects.toMatchObject({ status: 409 });
    const ausente = cenario({ existe: false });
    await expect(ausente.excluir(TipoCadastro.CLIENTE)).rejects.toMatchObject({
      status: 409,
    });
    expect(alterado.apagar).not.toHaveBeenCalled();
    expect(ausente.apagar).not.toHaveBeenCalled();
  });
  it('exige motivo e confirmação', async () => {
    const campos = async (valor: object) =>
      (await validate(plainToInstance(ExcluirCadastroDto, valor))).map(
        (e) => e.property,
      );
    expect(await campos(dados)).toEqual([]);
    expect(await campos({ ...dados, motivo: ' ', confirmacao: false })).toEqual(
      ['motivo', 'confirmacao'],
    );
  });
});
