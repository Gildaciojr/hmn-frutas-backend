import { Test } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma, StatusVenda } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { assertSaleStock, assertStockTransition, assertUnchangedOrigin } from './stock-transaction';

const d = (value: number | string) => new Prisma.Decimal(value);

describe('Lote01 origin stock invariants', () => {
  it.each([
    { before: -10, after: -10, blocked: false },
    { before: -10, after: -11, blocked: true },
    { before: -10, after: -5, blocked: true },
    { before: -10, after: 0, blocked: false },
    { before: 2, after: -1, blocked: true },
  ])('keeps historical policy %j', ({ before, after, blocked }) => {
    const work = () => assertStockTransition(d(before), d(after), 'da origem');
    if (blocked) expect(work).toThrow(ConflictException);
    else expect(work).not.toThrow();
  });

  it.each([
    { supplied: undefined, current: 'origin' },
    { supplied: 'origin', current: 'origin' },
    { supplied: ' origin ', current: 'origin' },
    { supplied: null, current: null },
  ])('preserves omitted/equivalent origin %p', ({ supplied, current }) => {
    expect(() => assertUnchangedOrigin(supplied, current)).not.toThrow();
  });
  it.each([null, '', ' ', 1, false, {}, []])('rejects invalid/unlink origin %p', supplied => {
    expect(() => assertUnchangedOrigin(supplied, 'origin')).toThrow(BadRequestException);
  });
  it.each([['other', 'origin'], ['origin', null]])('rejects relocation/link %p', (supplied, current) => {
    expect(() => assertUnchangedOrigin(supplied, current)).toThrow(ConflictException);
  });

  it.each([
    { g: '10', consumed: '5', next: 5, previous: undefined, blocked: false },
    { g: '30', consumed: '1e-21', next: 10, previous: undefined, blocked: true },
    { g: '10', consumed: '5', next: 6, previous: undefined, blocked: true },
    { g: '4', consumed: '0', next: 5, previous: undefined, blocked: true },
    { g: '0', consumed: '10', next: 10, previous: 10, blocked: false },
    { g: '0', consumed: '10', next: 11, previous: 10, blocked: true },
    { g: '20', consumed: '12', next: 12, previous: 12, blocked: false },
    { g: '20', consumed: '12', next: 11, previous: 12, blocked: true },
    { g: '20', consumed: '12', next: 10, previous: 12, blocked: false },
    { g: '0.2', consumed: '9.8', next: 0.2, previous: undefined, blocked: false },
    { g: '0.2', consumed: '9.8', next: 0.20000000000000004, previous: undefined, blocked: true },
  ])('validates G and N without double consumption %j', async scenario => {
    const query = jest.fn((sql: Prisma.Sql) => Promise.resolve(sql.text.includes('AS weight')
      ? [{ weight: d(scenario.consumed) }] : [{ balance: d(scenario.g) }]));
    const module = await Test.createTestingModule({ providers: [{ provide: PrismaService, useValue: { $queryRaw: query } }] }).compile();
    try {
      const work = assertSaleStock(module.get(PrismaService), { id: 'origin', kgBruto: 10 }, scenario.next,
        scenario.previous === undefined ? undefined : { pesoBruto: scenario.previous, status: StatusVenda.ABERTA });
      if (scenario.blocked) await expect(work).rejects.toBeInstanceOf(BadRequestException);
      else await expect(work).resolves.toBeUndefined();
    } finally { await module.close(); }
  });
});
