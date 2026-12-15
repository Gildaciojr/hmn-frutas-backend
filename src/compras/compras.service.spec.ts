import { Test, TestingModule } from '@nestjs/testing';
import { ComprasService } from './compras.service';
import { PrismaService } from '../prisma/prisma.service';

describe('ComprasService', () => {
  let service: ComprasService;
  const findMany = jest.fn(() => Promise.resolve([]));

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ComprasService, { provide: PrismaService, useValue: { compra: { findMany } } }],
    }).compile();

    service = module.get<ComprasService>(ComprasService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
  it('lists purchases through the injected persistence with the existing ordering', async () => {
    await expect(service.findAll()).resolves.toEqual([]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { createdAt: 'desc' } }));
  });
});
