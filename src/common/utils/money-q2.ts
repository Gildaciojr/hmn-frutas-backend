import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export function q2(value: Prisma.Decimal): Prisma.Decimal {
  if (!value.isFinite()) throw new BadRequestException('Valor monetário deve ser finito');
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}
