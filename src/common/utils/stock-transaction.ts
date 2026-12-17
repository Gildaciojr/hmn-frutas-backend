import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma, StatusVenda } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { serializableTransaction } from '../../financeiro/financial-state';
import { InsufficientStockRejection } from './intention-rejection';

// Float canonical decimals span exponents -324..308. Including bigint-sized
// row counts, 700 significant digits cover their exact sums/differences.
// Clone only: the monetary Decimal constructor/configuration is unchanged.
const PhysicalDecimal = Prisma.Decimal.clone({ precision: 700 });

// Shared consumption relation for nominal reads, filtering and availability.
// An absent origin is never allocated to a purchase.
function originConsumptionSql(ids?: Prisma.Sql): Prisma.Sql {
  const filter = ids ? Prisma.sql`AND "compraOrigemId" IN (${ids})` : Prisma.empty;
  return Prisma.sql`
    SELECT "compraOrigemId" AS id,"pesoBruto"::text::numeric AS weight,'VENDA'::text AS kind FROM "Venda"
    WHERE "compraOrigemId" IS NOT NULL AND (status<>${StatusVenda.CANCELADA}::"StatusVenda" OR "cancelamentoSemRetorno") ${filter}
    UNION ALL
    SELECT "compraOrigemId" AS id,"pesoBruto"::text::numeric AS weight,'PERDA'::text AS kind FROM "PerdaEstoque"
    WHERE "compraOrigemId" IS NOT NULL AND estado='EFETIVA'::"EstadoPerda" ${filter}
  `;
}

export function originNominalRowsSql(): Prisma.Sql {
  return Prisma.sql`SELECT c.id,(CASE WHEN c.status='CANCELADA' AND NOT c."cancelamentoMantemEstoque" THEN 0 ELSE c."kgBruto"::text::numeric END)-COALESCE(u.weight,0) AS nominal
    FROM "Compra" c LEFT JOIN (
      SELECT id,SUM(weight) AS weight FROM (${originConsumptionSql()}) movements GROUP BY id
    ) u ON u.id=c.id`;
}

export const emptyOriginMovements = { pesoBrutoVendidoKg: 0, pesoBrutoVendidoExatoKg: '0', perdasEfetivasKg: 0, perdasEfetivasExatoKg: '0' };
// Totals cover the whole origin, independent of the displayed collections' pages.
export async function originMovementTotals(tx: Prisma.TransactionClient, ids: readonly string[]) {
  const result = new Map(ids.map(id => [id, { ...emptyOriginMovements }]));
  if (!ids.length) return result;
  const rows = await tx.$queryRaw<{ id: string; sold: Prisma.Decimal; lost: Prisma.Decimal }[]>(Prisma.sql`
    SELECT id,COALESCE(SUM(weight) FILTER (WHERE kind='VENDA'),0) AS sold,
      COALESCE(SUM(weight) FILTER (WHERE kind='PERDA'),0) AS lost
    FROM (${originConsumptionSql(Prisma.join(ids))}) movements GROUP BY id
  `);
  for (const row of rows) {
    const sold = new PhysicalDecimal(row.sold), lost = new PhysicalDecimal(row.lost);
    result.set(row.id, { pesoBrutoVendidoKg: physicalNumber(sold), pesoBrutoVendidoExatoKg: sold.toString(), perdasEfetivasKg: physicalNumber(lost), perdasEfetivasExatoKg: lost.toString() });
  }
  return result;
}

export function physicalAvailability(global: Prisma.Decimal, nominal: Prisma.Decimal) {
  const maximum = PhysicalDecimal.max(0, PhysicalDecimal.min(global, nominal));
  return {
    saldoNominalKg: physicalNumber(nominal), saldoNominalExatoKg: nominal.toString(),
    estoqueGlobalDisponivelKg: physicalNumber(global), estoqueGlobalDisponivelExatoKg: global.toString(),
    disponibilidadeMaximaKg: physicalNumber(maximum), disponibilidadeMaximaExataKg: maximum.toString(),
  };
}

export function physicalNumber(value: Prisma.Decimal): number {
  const numeric = value.toNumber();
  if (!Number.isFinite(numeric)) throw new ConflictException('Saldo físico fora do intervalo numérico da API');
  if (new PhysicalDecimal(numeric).lte(value)) return numeric;
  // Largest representable Float not overstating the exact physical balance.
  // No kg scale, epsilon or monetary rounding is introduced.
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, numeric);
  const bits = view.getBigUint64(0);
  view.setBigUint64(0, numeric === 0 ? (1n << 63n) | 1n : numeric > 0 ? bits - 1n : bits + 1n);
  return view.getFloat64(0);
}

export async function stockBalance(tx: Prisma.TransactionClient): Promise<Prisma.Decimal> {
  // Sum the shortest round-trippable representation of each stored Float,
  // before aggregation. No kg scale or tolerance that permits extra consumption.
  const [balance] = await tx.$queryRaw<{ balance: Prisma.Decimal }[]>(Prisma.sql`
    SELECT
      (SELECT COALESCE(SUM("kgBruto"::text::numeric), 0) FROM "Compra" WHERE status<>'CANCELADA' OR "cancelamentoMantemEstoque") -
      (SELECT COALESCE(SUM("pesoBruto"::text::numeric), 0) FROM "Venda"
       WHERE status <> ${StatusVenda.CANCELADA}::"StatusVenda" OR "cancelamentoSemRetorno") -
      (SELECT COALESCE(SUM("pesoBruto"::text::numeric), 0) FROM "PerdaEstoque"
       WHERE estado='EFETIVA'::"EstadoPerda") AS balance
  `);
  return new PhysicalDecimal(balance.balance);
}

export async function originBalance(
  tx: Prisma.TransactionClient,
  origin: { id: string; kgBruto: number },
): Promise<Prisma.Decimal> {
  const [consumption] = await tx.$queryRaw<{ weight: Prisma.Decimal }[]>(Prisma.sql`
    SELECT COALESCE(SUM(weight),0) AS weight FROM (${originConsumptionSql(Prisma.join([origin.id]))}) movements
  `);
  return new PhysicalDecimal(origin.kgBruto).sub(consumption.weight);
}

export async function lossWeight(tx: Prisma.TransactionClient): Promise<Prisma.Decimal> {
  const [row] = await tx.$queryRaw<{ loss: Prisma.Decimal }[]>(Prisma.sql`
    SELECT COALESCE(SUM("pesoBruto"::text::numeric),0) AS loss FROM "PerdaEstoque" WHERE estado='EFETIVA'::"EstadoPerda"
  `);
  return new PhysicalDecimal(row.loss);
}

export async function originAvailability<T extends { id: string; kgBruto: number }>(
  tx: Prisma.TransactionClient, origins: readonly T[],
) {
  const global = await stockBalance(tx);
  if (!origins.length) return [];
  const ids = Prisma.join(origins.map(origin => origin.id));
  const rows = await tx.$queryRaw<{ id: string; weight: Prisma.Decimal }[]>(Prisma.sql`
    SELECT id,SUM(weight) AS weight FROM (${originConsumptionSql(ids)}) movements GROUP BY id
  `);
  const used = new Map(rows.map(row => [row.id,row.weight]));
  return origins.map(origin => {
    const nominal = new PhysicalDecimal(origin.kgBruto).sub(used.get(origin.id) ?? 0);
    return { ...origin, ...physicalAvailability(global, nominal) };
  });
}

// Historical negative stock may remain unchanged, but no partial recovery or
// worsening is introduced here. A transition must either preserve it or resolve it.
export function assertStockTransition(
  before: Prisma.Decimal,
  after: Prisma.Decimal,
  scope: string,
): void {
  if (after.lt(0) && !after.eq(before)) {
    throw new ConflictException(
      `Mutação bloqueada: o estoque ${scope} resultante seria negativo. Revise o saldo e a operação.`,
    );
  }
}

export function assertUnchangedOrigin(supplied: unknown, current: string | null): void {
  if (supplied === undefined) return;
  if (supplied === null && current === null) return;
  if (typeof supplied !== 'string' || !supplied.trim()) {
    throw new BadRequestException('Compra de origem inválida; desvinculação não permitida');
  }
  if (supplied.trim() !== current) {
    throw new ConflictException('Alteração da compra de origem não permitida nesta etapa');
  }
}

export async function assertSaleStock(
  tx: Prisma.TransactionClient,
  origin: { id: string; kgBruto: number } | null,
  nextWeight: number,
  previous?: { pesoBruto: number; status: StatusVenda },
): Promise<void> {
  const previousWeight = previous && previous.status !== StatusVenda.CANCELADA
    ? new Prisma.Decimal(previous.pesoBruto) : new Prisma.Decimal(0);
  const next = new Prisma.Decimal(nextWeight);
  const global = await stockBalance(tx);
  if (next.gt(global.add(previousWeight)) && (!previous || !next.eq(previousWeight))) {
    throw new InsufficientStockRejection('Estoque insuficiente: limite global excedido');
  }
  assertStockTransition(global, global.add(previousWeight).sub(next), 'global');
  if (origin) {
    const nominal = await originBalance(tx, origin);
    if (next.gt(nominal.add(previousWeight)) && (!previous || !next.eq(previousWeight))) {
      throw new InsufficientStockRejection('Saldo nominal da origem insuficiente');
    }
    assertStockTransition(nominal, nominal.add(previousWeight).sub(next), 'da origem');
  }
}

// Every application writer of physical stock uses the same predicate reads.
// PostgreSQL SSI retries the whole operation when concurrent writes invalidate them.
// No session lock can leak into the pool; no process-local lock is involved.
export function stockTransaction<T>(
  prisma: Pick<PrismaService, '$transaction'>,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return serializableTransaction(prisma, async (tx) => {
    const before = await stockBalance(tx);
    const result = await work(tx);
    const after = await stockBalance(tx);
    assertStockTransition(before, after, 'global');
    return result;
  });
}
