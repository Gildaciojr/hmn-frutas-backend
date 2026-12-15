import { Test } from '@nestjs/testing';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { TipoCliente } from '@prisma/client';
import { ClientesController } from './clientes.controller';
import { ClientesService } from './clientes.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { CreateClienteDto } from './dto/create-cliente.dto';

describe('ClientesController delegation and authentication contract', () => {
  it('forwards a real create DTO and preserves the existing authentication guard', async () => {
    const create = jest.fn((data: CreateClienteDto) => Promise.resolve({ id: 'synthetic-client', ...data }));
    const module = await Test.createTestingModule({ controllers: [ClientesController], providers: [{ provide: ClientesService, useValue: { create } }] }).compile();
    const data: CreateClienteDto = { tipoCliente: TipoCliente.PESSOA_FISICA, nome: 'Cliente sintético' };
    await expect(module.get(ClientesController).create(data)).resolves.toEqual({ id: 'synthetic-client', ...data });
    expect(create).toHaveBeenCalledWith(data);
    const guards: unknown = Reflect.getMetadata(GUARDS_METADATA, ClientesController);
    expect(guards).toContain(JwtAuthGuard);
    await module.close();
  });
});
