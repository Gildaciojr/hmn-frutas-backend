import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { originMovementTotals } from './stock-transaction';

describe('L05 authoritative origin movement totals', () => {
  it('keeps exact fractions, separates sales/losses and initializes empty origins in one query', async () => {
    const query = jest.fn((sql: Prisma.Sql) => {
      expect(sql.text).toContain("FILTER (WHERE kind='VENDA')");
      expect(sql.text).toContain("estado='EFETIVA'");
      expect(sql.text).not.toMatch(/LIMIT|OFFSET/);
      return Promise.resolve([
        {
          id: 'origin',
          sold: new Prisma.Decimal('0.30000000000000001'),
          lost: new Prisma.Decimal('0.00000000000000001'),
        },
      ]);
    });
    const module = await Test.createTestingModule({
      providers: [{ provide: PrismaService, useValue: { $queryRaw: query } }],
    }).compile();
    try {
      const totals = await originMovementTotals(module.get(PrismaService), [
        'origin',
        'empty',
      ]);
      expect(totals.get('origin')?.pesoBrutoVendidoExatoKg).toBe(
        '0.30000000000000001',
      );
      expect(totals.get('origin')?.perdasEfetivasExatoKg).toBe('1e-17');
      expect(totals.get('empty')?.pesoBrutoVendidoExatoKg).toBe('0');
      expect(query).toHaveBeenCalledTimes(1);
      expect(
        (await originMovementTotals(module.get(PrismaService), [])).size,
      ).toBe(0);
      expect(query).toHaveBeenCalledTimes(1);
    } finally {
      await module.close();
    }
  });
});
