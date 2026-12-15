import { Test, TestingModule } from '@nestjs/testing';
import { ClientesService } from './clientes.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotFoundException } from '@nestjs/common';

describe('ClientesService', () => {
  let service: ClientesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ClientesService, { provide: PrismaService, useValue: { cliente: { findUnique: jest.fn(() => Promise.resolve(null)) } } }],
    }).compile();

    service = module.get<ClientesService>(ClientesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
  it('reports a missing client using the existing service behavior', async () => {
    await expect(service.findOne('synthetic-missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});
