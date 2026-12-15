import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma, TipoIntencaoOperacional } from '@prisma/client';
import { UpdateVendaDto } from '../../vendas/dto/update-venda.dto';
import { intentionFingerprint } from './operational-intention';
import { q2 } from './money-q2';
import { isSerializationFailure } from '../../financeiro/financial-state';

const version = {
  operacaoUpdatedAt: '2026-12-10T12:00:00.000Z', operacaoRevisao: 1,
  titulos: [{ id: '1555d7b8-33e2-4b56-a1fa-0387bbded369', updatedAt: '2026-12-10T12:00:00.000Z', revisao: 2 }],
};
describe('Release 00.1.3 contract and precision regressions', () => {
  it('retries only explicit PostgreSQL serialization/deadlock codes, including adapter COMMIT errors', () => {
    for (const kind of ['postgres', 'TransactionWriteConflict']) for (const originalCode of ['40P01', '40001']) expect(isSerializationFailure(Object.assign(new Error('adapter failure'), { name: 'DriverAdapterError', cause: { kind, originalCode } }))).toBe(true);
    expect(isSerializationFailure(new Error('deadlock detected'))).toBe(false);
    expect(isSerializationFailure(Object.assign(new Error(), { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict', originalCode: '23505' } }))).toBe(false);
    expect(isSerializationFailure(new Prisma.PrismaClientKnownRequestError('raw deadlock', { code: 'P2010', clientVersion: '7.8.0', meta: { code: '40P01' } }))).toBe(true);
  });
  it.each([null, [], {}, [null], [{ id: 'invalid' }], [...version.titulos, ...version.titulos]])('rejects malformed/duplicate title sets %p without throwing', async (titulos: unknown) => {
    const dto = plainToInstance(UpdateVendaDto, { versaoEsperada: { ...version, titulos } });
    expect((await validate(dto)).length).toBeGreaterThan(0);
  });
  it('validates complete server revision and exact UTC millisecond precision', async () => {
    expect(await validate(plainToInstance(UpdateVendaDto, { versaoEsperada: version }))).toHaveLength(0);
    for (const invalid of [{ ...version, operacaoRevisao: -1 }, { ...version, operacaoRevisao: '1' }, { ...version, operacaoUpdatedAt: '2026-12-10' }, { ...version, operacaoRevisao: 2147483648 }])
      expect((await validate(plainToInstance(UpdateVendaDto, { versaoEsperada: invalid }))).length).toBeGreaterThan(0);
  });
  it.each([['0.004', '0'], ['0.005', '0.01'], ['0.006', '0.01'], ['1.005', '1.01'], ['9999999999.995', '10000000000']])('quantizes %s with explicit half-up and keeps overflow visible', (input, result) => {
    expect(q2(new Prisma.Decimal(input)).toString()).toBe(result);
  });
  it('canonicalizes order and numerical defaults without collapsing distinct intentions', () => {
    const type = TipoIntencaoOperacional.VENDA_CRIAR;
    expect(intentionFingerprint({ pesoBruto: 10, precoMelancia: 1 }, type))
      .toBe(intentionFingerprint({ precoMelancia: 1.0, pesoBruto: 10.0, pesoDesconto: 0, freteTotal: 0 }, type));
    expect(intentionFingerprint({ pesoBruto: 10, observacoes: 'a' }, type))
      .not.toBe(intentionFingerprint({ pesoBruto: 10, observacoes: 'b' }, type));
    expect(intentionFingerprint({ pesoBruto: 10 }, type))
      .not.toBe(intentionFingerprint({ pesoBruto: 10 }, TipoIntencaoOperacional.COMPRA_CRIAR));
  });
});
