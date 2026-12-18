import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { from, mergeMap, Observable } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';

interface AgreementState { id: string; label: string }
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
/** Enriquecimento de leitura; não altera estado ou valores persistidos. */
export function projectNegotiatedTitles<T>(value: T, states: ReadonlyMap<string, AgreementState> = new Map()): T {
  return project(value, states) as T;
}
function project(value: unknown, states: ReadonlyMap<string, AgreementState>): unknown {
  if (Array.isArray(value)) return value.map(v => project(v, states));
  if (!record(value)) return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) result[key] = project(item, states);
  if (typeof value.substituidaPorAcordoId === 'string' && 'valorRestante' in value) {
    result.saldoNegociado = value.valorRestante;
    result.valorRestante = value.valorRestante instanceof Prisma.Decimal ? new Prisma.Decimal(0) : 0;
    if ('vencido' in value) result.vencido = false;
  }
  const state = typeof value.id === 'string' ? states.get(value.id) : undefined;
  if (state) { result.acordoReferenciaId = state.id; result.situacaoAcordo = state.label; }
  return result;
}
@Injectable()
export class NegotiatedTitleInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    // Command snapshots and fingerprints remain untouched. Only GET projections are enriched.
    const request = context.switchToHttp().getRequest<{ method: string }>();
    return next.handle().pipe(mergeMap((value: unknown) => from(request.method === 'GET' ? this.enrich(value) : Promise.resolve(project(value, new Map())))));
  }
  private buscarVinculos(ids: string[]) {
    return this.prisma.acordoTitulo.findMany({ where: { OR: [{ transacaoId: { in: ids } }, { transacao: { compraId: { in: ids } } }, { transacao: { vendaId: { in: ids } } }] },
      include: { transacao: { select: { compraId: true, vendaId: true, substituidaPorAcordoId: true, clienteId: true, fornecedorId: true } }, acordo: { include: { titulo: { select: { valorPago: true, valorRestante: true } } } } }, orderBy: { acordo: { createdAt: 'desc' } } });
  }
  private async enrich(value: unknown) {
    const ids = new Set<string>();
    function scan(v: unknown) { if (Array.isArray(v)) { v.forEach(scan); return; } if (!record(v)) return; if (typeof v.id === 'string') ids.add(v.id); Object.values(v).forEach(scan); }
    scan(value);
    if (!ids.size) return value;
    // O PostgreSQL limita os parâmetros de uma consulta (32.767) e cada id é usado três vezes:
    // respostas grandes (histórico completo) são consultadas em lotes para nunca estourar o limite.
    const todos = [...ids];
    const links: Awaited<ReturnType<NegotiatedTitleInterceptor['buscarVinculos']>> = [];
    for (let inicio = 0; inicio < todos.length; inicio += 2000) links.push(...(await this.buscarVinculos(todos.slice(inicio, inicio + 2000))));
    // A precedência entre acordos é global (o mais recente vence), não por lote.
    links.sort((x, y) => y.acordo.createdAt.getTime() - x.acordo.createdAt.getTime());
    const states = new Map<string, AgreementState>();
    for (const link of links) {
      const a = link.acordo;
      if ((a.tipo === "ENTRADA" ? link.transacao.clienteId : link.transacao.fornecedorId) !== a.contraparteId) continue;
      // A later active agreement takes precedence over reversed history.
      if (link.transacao.substituidaPorAcordoId && link.transacao.substituidaPorAcordoId !== a.id) continue;
      const label = a.estado === 'REVERTIDO' ? 'Acordo revertido' : a.valorAcordado.isZero() ? 'Liquidada por desconto integral' : new Prisma.Decimal(a.titulo?.valorRestante ?? 0).isZero() ? 'Liquidada mediante acordo' : new Prisma.Decimal(a.titulo?.valorPago ?? 0).gt(0) ? 'Acordo parcialmente pago' : 'Acordo em aberto';
      for (const id of [link.transacaoId, link.transacao.compraId, link.transacao.vendaId]) if (id && !states.has(id)) states.set(id, { id: a.id, label });
    }
    return project(value, states);
  }
}
