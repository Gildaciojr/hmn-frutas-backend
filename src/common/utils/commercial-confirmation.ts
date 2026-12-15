import { requireAuditReason } from '../../gestao/audit-context';
import { q2 } from './money-q2';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertDerivedValue, assertMoney } from './operational-values';

export enum ConfirmacaoComercial {
  MANTER = 'MANTER',
  RECALCULAR = 'RECALCULAR',
  NEGOCIAR = 'NEGOCIAR',
}

export function commercialValue(options: {
  confirmation?: ConfirmacaoComercial;
  previous?: Prisma.Decimal;
  calculated: Prisma.Decimal;
  supplied?: number;
  changed: boolean;
  legacyCreationNegotiation?: boolean;
}): Prisma.Decimal {
  const { confirmation, previous, calculated, supplied, changed } = options;
  if (
    confirmation !== undefined &&
    !Object.values(ConfirmacaoComercial).includes(confirmation)
  ) {
    throw new BadRequestException('Confirmação comercial inválida');
  }
  if (previous && changed && confirmation === undefined) {
    throw new ConflictException(
      'Alteração comercial exige confirmacaoComercial: MANTER, RECALCULAR ou NEGOCIAR',
    );
  }
  let result: Prisma.Decimal;
  switch (confirmation) {
    case ConfirmacaoComercial.MANTER:
      if (!previous)
        throw new BadRequestException('MANTER exige uma operação existente');
      result = previous;
      break;
    case ConfirmacaoComercial.RECALCULAR:
      result = q2(calculated);
      break;
    case ConfirmacaoComercial.NEGOCIAR:
      if (supplied === undefined)
        throw new BadRequestException(
          'NEGOCIAR exige valor comercial explícito',
        );
      result = new Prisma.Decimal(supplied);
      break;
    default:
      if (
        !previous &&
        options.legacyCreationNegotiation &&
        supplied !== undefined
      ) {
        result = new Prisma.Decimal(supplied);
      } else {
        result = previous ?? q2(calculated);
        assertDerivedValue(supplied, result, 'Valor comercial', true);
      }
  }
  assertMoney(result, 'Valor comercial', true);
  if (
    (confirmation === ConfirmacaoComercial.NEGOCIAR ||
      (!previous &&
        options.legacyCreationNegotiation &&
        supplied !== undefined)) &&
    !result.eq(result.toDecimalPlaces(2))
  ) {
    throw new BadRequestException(
      'Valor negociado deve ter até duas casas decimais',
    );
  }
  if (previous && (changed || !result.eq(previous))) requireAuditReason();
  return result;
}
