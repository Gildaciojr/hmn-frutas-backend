import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [AuthService, { provide: UsersService, useValue: { findByLogin: jest.fn(() => Promise.resolve(null)) } }, { provide: JwtService, useValue: { sign: jest.fn() } }],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
  it('rejects an unknown user before issuing a token', async () => {
    await expect(service.login('synthetic', 'synthetic')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
