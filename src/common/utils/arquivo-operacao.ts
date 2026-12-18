import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

/** Visões das listas operacionais de compras e vendas. */
export const VISOES_OPERACAO = [
  'ATIVAS',
  'CANCELADAS',
  'ARQUIVADAS',
  'TODAS',
] as const;
export type VisaoOperacao = (typeof VISOES_OPERACAO)[number];

export type EntidadeArquivo = 'ArquivoCompra' | 'ArquivoVenda';

type Leitor = Pick<PrismaService, '$queryRaw'>;

/**
 * Operações arquivadas: o último registro de arquivamento da operação é ARQUIVAR.
 * O arquivamento só muda a visibilidade nas listas operacionais; nada financeiro ou físico é tocado.
 */
export async function idsArquivados(
  db: Leitor,
  entidade: EntidadeArquivo,
): Promise<string[]> {
  const linhas = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT x."entidadeId" AS id FROM (
      SELECT DISTINCT ON ("entidadeId") "entidadeId", acao
      FROM "AuditoriaOperacional"
      WHERE entidade = ${entidade}
      ORDER BY "entidadeId", "createdAt" DESC, id DESC
    ) x WHERE x.acao = 'ARQUIVAR'`);
  return linhas.map((linha) => linha.id);
}

/** Consulta pontual: a operação está arquivada neste momento? */
export async function estaArquivada(
  db: Leitor,
  entidade: EntidadeArquivo,
  id: string,
): Promise<boolean> {
  const linhas = await db.$queryRaw<{ acao: string }[]>(Prisma.sql`
    SELECT acao FROM "AuditoriaOperacional"
    WHERE entidade = ${entidade} AND "entidadeId" = ${id}
    ORDER BY "createdAt" DESC, id DESC LIMIT 1`);
  return linhas[0]?.acao === 'ARQUIVAR';
}

/**
 * Visão pedida pela lista operacional. Sem visão, o contrato anterior é mantido integralmente
 * (inclusive o filtro explícito de status CANCELADA, que continua listando também as arquivadas).
 * Listas financeiras (saldo em aberto) nunca aplicam o arquivamento.
 */
export async function filtroDeVisao(
  db: Leitor,
  entidade: EntidadeArquivo,
  visao: VisaoOperacao | undefined,
  statusCancelada: string,
): Promise<{
  status?: string | { not: string };
  id?: { in: string[] } | { notIn: string[] };
}> {
  if (visao === 'TODAS') return {};
  if (visao === 'ARQUIVADAS')
    return { id: { in: await idsArquivados(db, entidade) } };
  if (visao === 'CANCELADAS')
    return {
      status: statusCancelada,
      id: { notIn: await idsArquivados(db, entidade) },
    };
  if (visao === 'ATIVAS') return { status: { not: statusCancelada } };
  return {};
}
