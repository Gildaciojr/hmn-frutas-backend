import { Test } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';
import { stockTransaction } from './stock-transaction';

describe('global stock transaction predicate', () => {
  it.each([
    { before: 1000, after: -600, rejects: true },
    { before: 1000, after: 0, rejects: false },
    { before: -10, after: -10, rejects: false },
    { before: -10, after: -5, rejects: true },
  ])('validates the postcondition without repairing historical stock %j', async (scenario) => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ balance: new Prisma.Decimal(scenario.before) }])
      .mockResolvedValueOnce([{ balance: new Prisma.Decimal(scenario.after) }]);
    const transaction = jest.fn((work: (tx: { $queryRaw: typeof query }) => Promise<unknown>, options: { isolationLevel: string }) => {
      expect(options).toEqual({ isolationLevel: 'Serializable' });
      return work({ $queryRaw: query });
    });
    const module = await Test.createTestingModule({ providers: [{ provide: PrismaService, useValue: { $transaction: transaction } }] }).compile();
    const promise = stockTransaction(module.get(PrismaService), () => Promise.resolve('written inside transaction'));
    if (scenario.rejects) await expect(promise).rejects.toBeInstanceOf(ConflictException);
    else await expect(promise).resolves.toBe('written inside transaction');
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0].text).toContain('SUM("kgBruto"::text::numeric)');
    expect(query.mock.calls[0][0].values).toEqual(['CANCELADA']);
    await module.close();
  });
});
