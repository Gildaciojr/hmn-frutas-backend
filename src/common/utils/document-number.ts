import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export enum DocumentKind {
  FOLHA = 'FOLHA',
  PEDIDO = 'PEDIDO',
  ROMANEIO = 'ROMANEIO',
}

export async function reserveDocumentNumber(
  tx: Prisma.TransactionClient,
  kind: DocumentKind,
  manual: string | null = null,
): Promise<string> {
  const [result] = await tx.$queryRaw<{ number: string | null }[]>(
    Prisma.sql`SELECT hmn_document_number(${kind}::text, ${manual}::text) AS number`,
  );
  if (!result?.number) {
    throw new ConflictException('Numeração automática esgotada; revisão administrativa necessária');
  }
  return result.number;
}
