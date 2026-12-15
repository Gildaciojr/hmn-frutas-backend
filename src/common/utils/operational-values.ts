import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export function assertNumericFields(
  data: object,
  fields: readonly string[],
): void {
  for (const field of fields) {
    const value: unknown = Reflect.get(data, field);
    if (
      value !== undefined &&
      (typeof value !== 'number' || !Number.isFinite(value))
    ) {
      throw new BadRequestException(`${field} deve ser um número finito`);
    }
  }
}

export function assertFiniteValue(value: number, field: string): void {
  if (!Number.isFinite(value)) {
    throw new BadRequestException(`${field} deve ser finito`);
  }
}

export function assertFruitCount(value: number): void {
  if (!Number.isInteger(value) || value <= 0 || value > 2147483647) {
    throw new BadRequestException(
      'Quantidade de frutas deve ser inteira e válida',
    );
  }
}

export function assertPrice(value: Prisma.Decimal): void {
  assertMoney(value, 'Preço por KG', true, '99999999.99');
  if (!value.eq(value.toDecimalPlaces(2))) {
    throw new BadRequestException(
      'Preço por KG deve respeitar as duas casas decimais da coluna existente',
    );
  }
}

export function assertDecimalInputs(
  data: object,
  fields: readonly { field: string; precision: 10 | 12; minimum: number }[],
): void {
  for (const { field, precision, minimum } of fields) {
    const value: unknown = Reflect.get(data, field);
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new BadRequestException(`${field} deve ser finito`);
    const decimal = new Prisma.Decimal(value);
    const maximum = precision === 10 ? '99999999.99' : '9999999999.99';
    if (decimal.lt(minimum) || decimal.abs().gt(maximum) || !decimal.eq(decimal.toDecimalPlaces(2))) {
      throw new BadRequestException(`${field} deve respeitar sinal, limite e duas casas decimais da coluna Decimal(${precision},2)`);
    }
  }
}

export function assertMoney(
  value: Prisma.Decimal,
  field: string,
  positive = false,
  maximum = '9999999999.99',
): void {
  if (
    !value.isFinite() ||
    value.lt(0) ||
    (positive && value.toDecimalPlaces(2).lte(0)) ||
    value.gt(maximum)
  ) {
    throw new BadRequestException(`${field} inválido`);
  }
}

// Compatibility fields remain accepted, but cannot override their source data.
// Money is compared at the existing database scale; no weight scale is added.
export function assertDerivedValue(
  supplied: number | undefined,
  expected: number | Prisma.Decimal,
  field: string,
  money = false,
): void {
  if (supplied === undefined) return;
  assertFiniteValue(supplied, field);
  const actual = new Prisma.Decimal(supplied);
  const canonical = new Prisma.Decimal(expected);
  const matches = money
    ? actual.toDecimalPlaces(2).eq(canonical.toDecimalPlaces(2))
    : actual.minus(canonical).abs().lte('0.000000001');
  if (!matches) {
    throw new BadRequestException(`${field} incompatível com os dados-base`);
  }
}
