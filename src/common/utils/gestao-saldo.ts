import { ConflictException, ForbiddenException } from '@nestjs/common';
import { auditContext } from '../../gestao/audit-context';
import { Prisma, Role, StatusFinanceiro } from '@prisma/client';
import type { PagamentoTransacao, Transacao } from '@prisma/client';

export type TituloGestao = Transacao & { pagamentos: Pick<PagamentoTransacao, 'valor'>[] };

const zero = (): Prisma.Decimal => new Prisma.Decimal(0);

export function somaPagamentos(title: TituloGestao): Prisma.Decimal {
  return title.pagamentos.reduce((sum, event) => sum.add(event.valor), zero());
}

/** Títulos ativos de uma operação (cancelamento legado "CANCELADO" não entra nas somas de saldo). */
export function titulosAtivos(titles: TituloGestao[]): TituloGestao[] {
  return titles.filter((title) => title.statusFinanceiro !== StatusFinanceiro.CANCELADO);
}

/**
 * Fotografia financeira separada em dimensões que nunca se misturam:
 * valor original, valor atual, caixa realizado, saldo ativo, saldo baixado sem caixa e excedente.
 */
export function resumoFinanceiro(titles: TituloGestao[]) {
  const ativos = titulosAtivos(titles);
  const soma = (pick: (title: TituloGestao) => Prisma.Decimal.Value | null | undefined) =>
    ativos.reduce((sum, title) => sum.add(pick(title) ?? 0), zero());
  const valorAtual = soma((t) => t.valor);
  return {
    valorOriginal: soma((t) => t.valorOriginal ?? t.valor),
    valorAtual,
    recebido: ativos.reduce((sum, title) => sum.add(somaPagamentos(title)), zero()),
    saldoAtivo: soma((t) => t.valorRestante),
    baixado: soma((t) => t.valorBaixado),
    excedente: soma((t) => t.valorExcedente),
    agrupadoEmAcordo: ativos.some((t) => t.substituidaPorAcordoId !== null || t.acordoOrigemId !== null),
  };
}

/** Baixa o saldo restante sem criar pagamento nem mexer no caixa. Retorna o valor baixado. */
export async function baixarSaldoTitulo(
  tx: Prisma.TransactionClient,
  title: TituloGestao,
  motivo: string,
): Promise<Prisma.Decimal> {
  if (title.substituidaPorAcordoId || title.acordoOrigemId)
    throw new ConflictException('O saldo deste título pertence a um acordo financeiro. Utilize o acordo.');
  const restante = new Prisma.Decimal(title.valorRestante ?? 0);
  if (title.statusFinanceiro === StatusFinanceiro.BAIXADO || new Prisma.Decimal(title.valorBaixado ?? 0).gt(0))
    throw new ConflictException('O saldo deste título já foi encerrado.');
  if (restante.lte(0)) throw new ConflictException('Não há saldo pendente para encerrar.');
  await tx.transacao.update({
    where: { id: title.id },
    data: {
      valorOriginal: title.valorOriginal ?? title.valor,
      valorBaixado: new Prisma.Decimal(title.valorBaixado ?? 0).add(restante),
      valorRestante: zero(),
      baixadoEm: new Date(),
      baixaMotivo: motivo,
      statusFinanceiro: StatusFinanceiro.BAIXADO,
    },
  });
  return restante;
}

/** Operações com caixa já realizado exigem perfil administrativo; o operador mantém apenas o que já podia. */
export async function assertAdminActor(tx: Prisma.TransactionClient, message: string): Promise<void> {
  const atorId = auditContext.getStore()?.atorId;
  if (!atorId) return; // Chamadas internas de fixture/domínio não passam pelo contexto HTTP.
  const actor = await tx.user.findUnique({ where: { id: atorId }, select: { role: true } });
  if (actor?.role !== Role.ADMIN) throw new ForbiddenException(message);
}
