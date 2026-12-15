import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;
  const login = jest.fn((identifier: string, password: string) => Promise.resolve({ identifier, passwordAcceptedForTest: password === 'synthetic' }));

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: { login } }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
  it('forwards the original login DTO fields to authentication', async () => {
    await controller.login({ login: 'synthetic', senha: 'synthetic' });
    expect(login).toHaveBeenCalledWith('synthetic', 'synthetic');
  });
});
