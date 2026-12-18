import { ForbiddenException, HttpException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { filtroDeVisao } from '../common/utils/arquivo-operacao';
import type { PrismaService } from '../prisma/prisma.service';
import {
  ArquivoOperacaoService,
  operacaoArquivoId,
} from './arquivo-operacao.service';

const ATOR = '00000000-0000-4000-8000-0000000000d1';
const CHAVE = '00000000-0000-4000-8000-0000000000e1';
const OP = '00000000-0000-4000-8000-0000000000f1';

function leitor(ids: string[]) {
  const consulta = jest.fn(() => Promise.resolve(ids.map((id) => ({ id }))));
  return { $queryRaw: consulta } as unknown as Pick<
    PrismaService,
    '$queryRaw'
  > & {
    $queryRaw: jest.Mock;
  };
}

describe('visões das listas de compras e vendas', () => {
  it('sem visão mantém o contrato anterior e nem consulta o arquivo', async () => {
    const db = leitor(['a']);
    await expect(
      filtroDeVisao(db, 'ArquivoCompra', undefined, 'CANCELADA'),
    ).resolves.toEqual({});
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('ATIVAS exclui canceladas; TODAS não filtra nada', async () => {
    const db = leitor(['a']);
    await expect(
      filtroDeVisao(db, 'ArquivoVenda', 'ATIVAS', 'CANCELADA'),
    ).resolves.toEqual({ status: { not: 'CANCELADA' } });
    await expect(
      filtroDeVisao(db, 'ArquivoVenda', 'TODAS', 'CANCELADA'),
    ).resolves.toEqual({});
  });
  it('CANCELADAS tira as arquivadas e ARQUIVADAS mostra só elas', async () => {
    const db = leitor(['a', 'b']);
    await expect(
      filtroDeVisao(db, 'ArquivoCompra', 'CANCELADAS', 'CANCELADA'),
    ).resolves.toEqual({ status: 'CANCELADA', id: { notIn: ['a', 'b'] } });
    await expect(
      filtroDeVisao(db, 'ArquivoCompra', 'ARQUIVADAS', 'CANCELADA'),
    ).resolves.toEqual({ id: { in: ['a', 'b'] } });
  });
});

describe('arquivar e restaurar a visibilidade: regras anteriores ao banco', () => {
  const servico = (role: Role | null) =>
    new ArquivoOperacaoService({
      user: { findUnique: () => Promise.resolve(role ? { role } : null) },
    } as unknown as PrismaService);
  const ator = { id: ATOR, nome: 'Proprietário' };

  it('só o proprietário arquiva', async () => {
    await expect(
      servico(Role.USER).executar(
        'ARQUIVAR',
        'COMPRA',
        OP,
        undefined,
        ator,
        CHAVE,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('exige Idempotency-Key e recusa chave que não é UUID', async () => {
    await expect(
      servico(Role.ADMIN).executar(
        'ARQUIVAR',
        'VENDA',
        OP,
        undefined,
        ator,
        undefined,
      ),
    ).rejects.toMatchObject({ status: 428 });
    await expect(
      servico(Role.ADMIN).executar(
        'ARQUIVAR',
        'VENDA',
        OP,
        undefined,
        ator,
        'abc',
      ),
    ).rejects.toBeInstanceOf(HttpException);
  });
  it('a identidade da operação é estável e separada por tipo e ator', () => {
    expect(operacaoArquivoId('COMPRA', ATOR, CHAVE)).toBe(
      operacaoArquivoId('COMPRA', ATOR, CHAVE),
    );
    expect(operacaoArquivoId('COMPRA', ATOR, CHAVE)).not.toBe(
      operacaoArquivoId('VENDA', ATOR, CHAVE),
    );
  });
});
