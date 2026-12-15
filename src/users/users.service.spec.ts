import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';

describe('UsersService', () => {
  let service: UsersService;
  const findUnique = jest.fn(() => Promise.resolve(null));

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [UsersService, { provide: PrismaService, useValue: { user: { findUnique } } }],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
  it('normalizes an email login before querying', async () => {
    await service.findByLogin('  SYNTHETIC@EXAMPLE.INVALID  ');
    expect(findUnique).toHaveBeenCalledWith({ where: { email: 'synthetic@example.invalid' } });
  });
});
