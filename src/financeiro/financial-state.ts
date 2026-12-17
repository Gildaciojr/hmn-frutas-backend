import { bindAudit } from '../gestao/audit-context';
import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  StatusFinanceiro,
  StatusPagamento,
  TipoTransacao,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { Transacao } from '@prisma/client';
import {
  getBusinessTodayYmd,
  parseOperationalDate,
} from '../common/utils/report-period';

export const openFinancialStatuses: StatusFinanceiro[] = [
  StatusFinanceiro.PENDENTE,
  StatusFinanceiro.PARCIAL,
];
export const financialDueOrder: Prisma.TransacaoOrderByWithRelationInput[] = [
  { vencimento: { sort: 'asc', nulls: 'last' } },
  { createdAt: 'asc' },
  { id: 'asc' },
];

export function financialProjection(
  valor: Prisma.Decimal,
  pago: Prisma.Decimal,
  baixado: Prisma.Decimal = new Prisma.Decimal(0),
) {
  const restante = Prisma.Decimal.max(valor.minus(pago).minus(baixado), 0);
  return {
    valorPago: pago,
    valorBaixado: baixado,
    // O excedente é caixa já realizado acima do valor comercial corrente. Nunca vira saldo negativo.
    valorExcedente: Prisma.Decimal.max(pago.minus(valor), 0),
    valorRestante: restante,
    statusFinanceiro: baixado.gt(0) && restante.isZero()
      ? StatusFinanceiro.BAIXADO
      : pago.isZero()
        ? StatusFinanceiro.PENDENTE
        : pago.lt(valor)
          ? StatusFinanceiro.PARCIAL
          : StatusFinanceiro.PAGO,
  };
}

export function assertFinancialConsistency(
  transacao: Transacao,
  pago: Prisma.Decimal,
) {
  if (transacao.substituidaPorAcordoId) throw new ConflictException('Título vinculado a acordo consolidado. Utilize o acordo.');
  const baixado = new Prisma.Decimal(transacao.valorBaixado ?? 0);
  const expected = financialProjection(transacao.valor, pago, baixado);
  if (
    pago.lt(0) ||
    !pago.eq(transacao.valorPago ?? 0) ||
    !expected.valorRestante.eq(transacao.valorRestante ?? 0) ||
    !expected.valorExcedente.eq(transacao.valorExcedente ?? 0) ||
    expected.statusFinanceiro !== transacao.statusFinanceiro
  ) {
    throw new ConflictException(
      'Inconsistência entre título e eventos de pagamento. Nova mutação bloqueada.',
    );
  }
  return expected;
}

export function paymentStatus(status: StatusFinanceiro, pago: Prisma.Decimal = new Prisma.Decimal(0)): StatusPagamento {
  // Saldo baixado não é pagamento: o progresso de caixa continua refletindo apenas o que foi recebido/pago.
  if (status === StatusFinanceiro.BAIXADO) return pago.gt(0) ? StatusPagamento.PARCIAL : StatusPagamento.PENDENTE;
  return status === StatusFinanceiro.PAGO
    ? StatusPagamento.PAGO
    : status === StatusFinanceiro.PARCIAL
      ? StatusPagamento.PARCIAL
      : StatusPagamento.PENDENTE;
}

export function isSerializationFailure(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034') return true;
    if (error.code === 'P2010') {
      // O adapter do PostgreSQL informa o SQLSTATE de consultas diretas aninhado.
      const adapter: unknown = error.meta?.driverAdapterError;
      if (adapter instanceof Error) return isSerializationFailure(adapter);
      return error.meta?.code === '40P01' || error.meta?.code === '40001';
    }
  }
  // Prisma's PostgreSQL adapter can surface COMMIT/trigger failures directly,
  // rather than wrapping them in P2034. Classify by SQLSTATE, never message text.
  if (!(error instanceof Error) || error.name !== 'DriverAdapterError') return false;
  const cause: unknown = error.cause;
  return cause !== null && typeof cause === 'object' &&
    (Reflect.get(cause, 'kind') === 'TransactionWriteConflict' || Reflect.get(cause, 'kind') === 'postgres') &&
    (Reflect.get(cause, 'originalCode') === '40P01' || Reflect.get(cause, 'originalCode') === '40001');
}

export async function serializableTransaction<T>(
  prisma: Pick<PrismaService, '$transaction'>,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async tx => { await bindAudit(tx); return work(tx); }, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error: unknown) {
      if (!isSerializationFailure(error)) throw error;
      if (attempt === 2)
        throw new ConflictException({code:'CONCORRENCIA_ESGOTADA',message:'Conflito concorrente. Tente novamente.'});
    }
  }
}

export function isOverdue(vencimento: Date | null, now = new Date()): boolean {
  return (
    vencimento !== null &&
    vencimento.getTime() <
      parseOperationalDate(getBusinessTodayYmd(now)).getTime()
  );
}

export function summarizeTitles(
  titles: (Transacao & {
    pagamentos: { valor: Prisma.Decimal; pagoEm: Date }[];
  })[],
  direction: TipoTransacao,
  now = new Date(),
) {
  let realizado = new Prisma.Decimal(0);
  let aberto = new Prisma.Decimal(0);
  let vencido = new Prisma.Decimal(0);
  let parcial = new Prisma.Decimal(0);
  let ultimoPagamento: Date | null = null;
  for (const title of titles) {
    if (title.tipo !== direction) continue;
    for (const event of title.pagamentos) {
      realizado = realizado.add(event.valor);
      if (!ultimoPagamento || event.pagoEm > ultimoPagamento)
        ultimoPagamento = event.pagoEm;
    }
    if (
      title.substituidaPorAcordoId ||
      !openFinancialStatuses.includes(title.statusFinanceiro) ||
      !new Prisma.Decimal(title.valorRestante ?? 0).gt(0)
    )
      continue;
    aberto = aberto.add(title.valorRestante ?? 0);
    if (isOverdue(title.vencimento, now))
      vencido = vencido.add(title.valorRestante ?? 0);
    if (title.statusFinanceiro === StatusFinanceiro.PARCIAL)
      parcial = parcial.add(title.valorRestante ?? 0);
  }
  return {
    realizado: realizado.toNumber(),
    aberto: aberto.toNumber(),
    vencido: vencido.toNumber(),
    parcial: parcial.toNumber(),
    ultimoPagamento,
  };
}
