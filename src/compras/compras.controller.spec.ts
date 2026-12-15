import { Test, TestingModule } from '@nestjs/testing';
import { ComprasController } from './compras.controller';
import { ComprasService } from './compras.service';
import { GestaoService } from '../gestao/gestao.service';

describe('ComprasController', () => {
  let controller: ComprasController;
  const findAll = jest.fn(() => Promise.resolve([]));

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ComprasController],
      providers: [
        { provide: ComprasService, useValue: { findAll } },
        { provide: GestaoService, useValue: {} },
      ],
    }).compile();

    controller = module.get<ComprasController>(ComprasController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
  it('delegates listing without replacing the service contract', async () => {
    await expect(controller.findAll()).resolves.toEqual([]);
    expect(findAll).toHaveBeenCalled();
  });
});
