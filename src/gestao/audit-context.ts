import { AsyncLocalStorage } from 'node:async_hooks';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
export interface AuditContext {
  atorId: string;
  motivo: string;
  chave: string;
}
export const auditContext = new AsyncLocalStorage<AuditContext>();
export async function bindAudit(tx: Prisma.TransactionClient): Promise<void> {
  const context = auditContext.getStore();
  if (!context) return;
  await tx.$queryRaw(
    Prisma.sql`SELECT set_config('hmn.actor_id',${context.atorId},true),set_config('hmn.motivo',${context.motivo},true),set_config('hmn.intention_key',${context.chave},true)`,
  );
}
export function requireAuditReason(): void {
  const context = auditContext.getStore();
  if (context && !context.motivo.trim())
    throw new BadRequestException(
      'Informe o motivo da alteração comercial ou financeira.',
    );
}
