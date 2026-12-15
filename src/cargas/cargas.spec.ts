import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { CargasService } from './cargas.service';
import { DetailCargaDto, SearchCargaDto } from './dto/cargas.dto';

describe('Cargas query boundaries', () => {
  it.each([
    { page: '0' },
    { page: '1.5' },
    { pageSize: '101' },
    { page: '21474837' },
    { fornecedorId: 'invalid' },
    { dataInicio: '2026-02-30' },
    { disponibilidadeNominal: 'ENCERRADA' },
    { disponibilidadeEfetiva: 'POSITIVA' },
    { ordem: 'DROP TABLE' },
    { busca: 'x'.repeat(121) },
  ])('rejects %j', async (input) => {
    expect(
      (await validate(plainToInstance(SearchCargaDto, input))).length,
    ).toBeGreaterThan(0);
  });
  it.each(['vendasPage', 'perdasPage', 'titulosPage', 'pagamentosPage'])(
    'bounds %s independently',
    async (key) => {
      expect(
        (await validate(plainToInstance(DetailCargaDto, { [key]: 0 }))).length,
      ).toBeGreaterThan(0);
      expect(
        await validate(
          plainToInstance(DetailCargaDto, {
            [key]: '2',
            [key + 'Size']: '100',
          }),
        ),
      ).toHaveLength(0);
    },
  );
  it('validates unknown query fields before database access', async () => {
    const transaction = jest.fn();
    const module = await Test.createTestingModule({
      providers: [
        CargasService,
        { provide: PrismaService, useValue: { $transaction: transaction } },
      ],
    }).compile();
    const input = { page: 1, unknown: true };
    try {
      await expect(
        module.get(CargasService).findAll(input),
      ).rejects.toBeInstanceOf(BadRequestException);
    } finally {
      await module.close();
    }
    expect(transaction).not.toHaveBeenCalled();
  });
});
