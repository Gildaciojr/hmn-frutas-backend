import { ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { VersaoEsperadaDto } from '../dto/versao-esperada.dto';
export type OperationalKind = 'COMPRA' | 'VENDA';
export interface HttpMutationContext { requireVersion: true }

export async function assertExpectedVersion(tx: Prisma.TransactionClient, kind: OperationalKind, id: string, expected?: VersaoEsperadaDto): Promise<void> {
  if (!expected) throw new HttpException({ code: 'VERSAO_OBRIGATORIA', message: 'Atualize a aplicação e informe a versão do snapshot editado.' }, 428);
  const operation = kind === 'COMPRA'
    ? await tx.compra.findUnique({ where: { id }, select: { id: true, revisao: true, updatedAt: true } })
    : await tx.venda.findUnique({ where: { id }, select: { id: true, revisao: true, updatedAt: true } });
  if (!operation) throw new NotFoundException('Operação não encontrada');
  const titles = await tx.transacao.findMany({ where: kind === 'COMPRA' ? { compraId: id } : { vendaId: id }, select: { id: true, updatedAt: true, revisao: true }, orderBy: { id: 'asc' } });
  const conflict = () => new ConflictException({ code: 'OPERACAO_DESATUALIZADA', message: 'A operação ou seu financeiro foi alterado. O rascunho foi preservado; consulte os dados atuais e revise antes de salvar.', versaoAtual: { operacaoUpdatedAt: operation.updatedAt.toISOString(), operacaoRevisao: operation.revisao, titulos: titles } });
  if (operation.revisao !== expected.operacaoRevisao || operation.updatedAt.toISOString() !== expected.operacaoUpdatedAt || titles.length !== expected.titulos.length || titles.some(t => !expected.titulos.some(e => e.id === t.id && e.revisao === t.revisao && e.updatedAt === t.updatedAt.toISOString()))) throw conflict();
  const where = { id, revisao: expected.operacaoRevisao, updatedAt: new Date(expected.operacaoUpdatedAt) };
  const claimed = kind === 'COMPRA'
    ? await tx.compra.updateMany({ where, data: { updatedAt: operation.updatedAt } })
    : await tx.venda.updateMany({ where, data: { updatedAt: operation.updatedAt } });
  if (claimed.count !== 1) throw conflict();
  // Lock and compare titles without updating financial records for descriptive edits.
  for (const title of titles) {
    const matched = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM "Transacao" WHERE id=${title.id} AND revisao=${title.revisao} AND "updatedAt"=${title.updatedAt} FOR UPDATE`);
    if (matched.length !== 1) throw conflict();
  }
}
