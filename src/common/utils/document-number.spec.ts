import { Test } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { DocumentKind, reserveDocumentNumber } from './document-number';

describe('document sequence adapter', () => {
  it.each(Object.values(DocumentKind))('reserves %s using parameterized SQL', async kind => {
    const query = jest.fn().mockResolvedValue([{ number: '000123' }]);
    const module = await Test.createTestingModule({ providers: [{ provide: PrismaService, useValue: { $queryRaw: query } }] }).compile();
    try {
      expect(await reserveDocumentNumber(module.get(PrismaService), kind)).toBe('000123');
      expect(query.mock.calls[0][0].values).toEqual([kind, null]);
    } finally { await module.close(); }
  });
  it('reports exhausted sequence instead of retrying forever', async () => {
    const query = jest.fn().mockResolvedValue([{ number: null }]);
    const module = await Test.createTestingModule({ providers: [{ provide: PrismaService, useValue: { $queryRaw: query } }] }).compile();
    try {
      await expect(reserveDocumentNumber(module.get(PrismaService), DocumentKind.PEDIDO)).rejects.toBeInstanceOf(ConflictException);
      expect(query).toHaveBeenCalledTimes(1);
    } finally { await module.close(); }
  });
});
