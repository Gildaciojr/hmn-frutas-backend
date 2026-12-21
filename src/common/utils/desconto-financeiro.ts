import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Desconto negociado em reais: opcional, duas casas, nunca zera nem inverte o título. */
export function descontoInformado(
  informado: number | null | undefined,
  persistido?: Prisma.Decimal | null,
): Prisma.Decimal {
  const valor = new Prisma.Decimal(
    informado === undefined ? (persistido ?? 0) : (informado ?? 0),
  );
  if (valor.lt(0) || !valor.eq(valor.toDecimalPlaces(2)))
    throw new BadRequestException(
      'O desconto deve ser um valor positivo com até duas casas decimais',
    );
  return valor;
}

/** Aplica o desconto uma única vez sobre o resultado comercial (calculado ou negociado). */
export function aplicarDesconto(
  comercial: Prisma.Decimal,
  desconto: Prisma.Decimal,
): Prisma.Decimal {
  if (desconto.gt(0) && desconto.gte(comercial))
    throw new BadRequestException(
      'O desconto precisa ser menor que o valor da operação',
    );
  return comercial.sub(desconto);
}
