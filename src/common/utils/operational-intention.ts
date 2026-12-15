import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma, TipoIntencaoOperacional } from '@prisma/client';
import type { IntencaoOperacional } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { stockTransaction } from './stock-transaction';
import { IntentionClassification, RejectedIntention, rejectionCandidate } from './intention-rejection';

export interface CreationIntent { requireKey: true; key?: string; contexto?: string }
export class IdempotentReplay extends Error {
  constructor(readonly snapshot: Prisma.JsonValue) { super('Idempotent replay'); }
}
function jsonValue(value: unknown): Prisma.InputJsonValue | null {
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Prisma.Decimal) return value.toString();
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(jsonValue);
  if (typeof value === 'object') {
    const object: Record<string, Prisma.InputJsonValue | null> = {};
    for (const key of Object.keys(value).sort()) {
      const item: unknown = Reflect.get(value, key);
      if (item !== undefined) object[key] = jsonValue(item);
    }
    return object;
  }
  throw new BadRequestException('Payload não serializável');
}
export function intentionFingerprint(payload: object, tipo: TipoIntencaoOperacional): string {
  const normalized: Record<string, unknown> = {};
  for (const key of Object.keys(payload).sort()) {
    const value: unknown = Reflect.get(payload, key);
    if (value !== undefined) normalized[key] = value;
  }
  const defaults = tipo === TipoIntencaoOperacional.COMPRA_CRIAR
    ? { despesas: 0, controleInterno: false }
    : tipo === TipoIntencaoOperacional.VENDA_CRIAR ? { pesoDesconto: 0, freteTotal: 0 } : {};
  for (const [key, value] of Object.entries(defaults)) if (normalized[key] === undefined) normalized[key] = value;
  const encoded = JSON.stringify(jsonValue({ versaoFingerprint: 1, tipo, contexto: 'AVULSA', payload: normalized }));
  return createHash('sha256').update(encoded).digest('hex');
}
function replay(row: IntencaoOperacional, fingerprint: string): never {
  if (row.versaoFingerprint !== 1 || row.fingerprint !== fingerprint) throw new ConflictException({ code: 'IDEMPOTENCY_PAYLOAD_MISMATCH', message: 'Esta intenção já foi usada com dados diferentes. Verifique o resultado anterior; não crie outra intenção após timeout sem revisão.',intencao:{classificacao:IntentionClassification.CONFLITO_FINGERPRINT,novaIntencaoPermitida:false} });
  if (row.resposta === null || row.respostaExpiraEm.getTime() <= Date.now()) throw new HttpException({ code: 'INTENCAO_EXPIRADA', message: 'Resultado preservado como tombstone; esta chave não pode criar outra operação.', operacaoId: row.compraId ?? row.vendaId ?? row.perdaId ?? row.acordoId,intencao:{classificacao:IntentionClassification.INTENCAO_EXPIRADA,novaIntencaoPermitida:false} }, 410);
  if(row.rejeitada) throwRejection(row,true);
  throw new IdempotentReplay(row.resposta);
}
function throwRejection(row:IntencaoOperacional,replayed:boolean):never {
  const body=row.resposta;
  if(!body || typeof body!=='object' || Array.isArray(body))throw new ConflictException('Snapshot da rejeição indisponível');
  throw new RejectedIntention(body,row.httpStatus,replayed);
}
export interface IntentionResource {
  compraId?: string | null;
  vendaId?: string | null;
  transacaoId?: string | null;
  perdaId?: string | null;
  acordoId?: string | null;
  pagamentoAcordoId?: string | null;
}
export async function withOperationalIntention<T extends { id: string }>(
  prisma: PrismaService,
  actorId: string,
  tipo: TipoIntencaoOperacional,
  payload: object,
  intent: CreationIntent | undefined,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  resolveResource: (tx: Prisma.TransactionClient, result: T) => Promise<IntentionResource>,
): Promise<T> {
  // Only trusted internal fixture/domain calls omit intent; every HTTP controller supplies requireKey.
  if (!intent) return stockTransaction(prisma, work);
  if (!intent.key) throw new HttpException({ code: 'INTENCAO_OBRIGATORIA', message: 'Atualize a aplicação e envie Idempotency-Key para esta intenção.' }, 428);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(intent.key)) throw new BadRequestException('Idempotency-Key deve ser UUID');
  const chave = intent.key.toLowerCase();
  const scope = { atorId: actorId, tipo, contexto: intent.contexto ?? 'AVULSA', chave };
  const where = { atorId_tipo_contexto_chave: scope };
  const fingerprint = intentionFingerprint(payload, tipo);
  try {
    const outcome=await stockTransaction<{confirmed:true,value:T}|{confirmed:false,row:IntencaoOperacional}>(prisma, async tx => {
      const existing = await tx.intencaoOperacional.findUnique({ where });
      if (existing) replay(existing, fingerprint);
      await tx.$executeRaw(Prisma.sql`SAVEPOINT hmn_intention_work`);
      let result:T;
      try { result=await work(tx); }
      catch(error:unknown){
        const financialKinds: TipoIntencaoOperacional[] = [TipoIntencaoOperacional.ACORDO_CRIAR, TipoIntencaoOperacional.ACORDO_PAGAR, TipoIntencaoOperacional.ACORDO_REVERTER];
        const financialKind = financialKinds.includes(tipo);
        const managementKind = ([TipoIntencaoOperacional.CADASTRO_SITUACAO,TipoIntencaoOperacional.COMPRA_CANCELAR,TipoIntencaoOperacional.VENDA_CANCELAR] as TipoIntencaoOperacional[]).includes(tipo);
        const candidate=rejectionCandidate(error) ?? ((financialKind || managementKind) && (error instanceof BadRequestException || error instanceof ConflictException || error instanceof NotFoundException)
          ? { code: managementKind ? 'GESTAO_REJEITADA' : 'ACORDO_REJEITADO', message: error.message, status: error.getStatus() === 400 ? 400 : 409 } : undefined);
        if(!candidate)throw error;
        // SQL uniqueness failures may have aborted the savepoint. Restore it
        // before persisting the terminal rejection; all business writes vanish.
        await tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT hmn_intention_work`);
        await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT hmn_intention_work`);
        const resposta={statusCode:candidate.status,error:candidate.status===409?'Conflict':'Bad Request',message:candidate.message,code:candidate.code,
          intencao:{classificacao:IntentionClassification.REJEICAO_DEFINITIVA,novaIntencaoPermitida:true,chave,tipo,fingerprint,versaoFingerprint:1}};
        const row=await tx.intencaoOperacional.create({data:{...scope,fingerprint,versaoFingerprint:1,rejeitada:true,resposta,httpStatus:candidate.status,respostaExpiraEm:new Date(Date.now()+90*86400000)}});
        return{confirmed:false,row};
      }
      await tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT hmn_intention_work`);
      const resource = await resolveResource(tx, result);
      const snapshot = jsonValue(result);
      if (snapshot === null) throw new ConflictException('Resultado da intenção inválido');
      await tx.intencaoOperacional.create({ data: { ...scope, ...resource, fingerprint, versaoFingerprint: 1, resposta: snapshot, httpStatus: 201, respostaExpiraEm: new Date(Date.now() + 90 * 86400000) } });
      return {confirmed:true,value:result};
    });
    if(!outcome.confirmed)throwRejection(outcome.row,false);
    return outcome.value;
  } catch (error: unknown) {
    // A unique conflict aborts the whole callback. Resolve only the scoped durable winner in a fresh snapshot.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const winner = await prisma.intencaoOperacional.findUnique({ where });
      if (winner) replay(winner, fingerprint);
    }
    if(error instanceof HttpException && !(error instanceof RejectedIntention)){
      const response=error.getResponse(),body=typeof response==='object'?response:{message:response};
      if('intencao' in body)throw error;
      const code='code' in body?body.code:undefined;
      const classificacao=code==='OPERACAO_DESATUALIZADA'?IntentionClassification.CONFLITO_REVISAO:code==='CONCORRENCIA_ESGOTADA'?IntentionClassification.CONCORRENCIA:error.getStatus()>=500?IntentionClassification.FALHA_INTERNA:IntentionClassification.RESULTADO_NAO_CONFIRMADO;
      throw new HttpException({...body,statusCode:error.getStatus(),intencao:{classificacao,novaIntencaoPermitida:false}},error.getStatus());
    }
    throw error;
  }
}

export async function createWithIntention<T extends { id: string }>(
  prisma: PrismaService,
  actorId: string,
  tipo: TipoIntencaoOperacional,
  payload: object,
  intent: CreationIntent | undefined,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (tipo !== TipoIntencaoOperacional.COMPRA_CRIAR && tipo !== TipoIntencaoOperacional.VENDA_CRIAR) {
    throw new BadRequestException('Tipo de criação comercial inválido');
  }
  return withOperationalIntention(prisma, actorId, tipo, payload, intent, work, async (tx, result) => {
    const title = await tx.transacao.findFirst({ where: tipo === TipoIntencaoOperacional.COMPRA_CRIAR ? { compraId: result.id } : { vendaId: result.id }, orderBy: { id: 'asc' } });
    if (!title) throw new ConflictException('Criação sem título financeiro bloqueada');
    return { compraId: tipo === TipoIntencaoOperacional.COMPRA_CRIAR ? result.id : null, vendaId: tipo === TipoIntencaoOperacional.VENDA_CRIAR ? result.id : null, transacaoId: title.id };
  });
}
