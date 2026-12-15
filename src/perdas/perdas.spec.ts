import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EstadoPerda, MotivoPerda, Prisma, TipoIntencaoOperacional } from '@prisma/client';
import { physicalNumber } from '../common/utils/stock-transaction';
import { PerdasService } from './perdas.service';
import { CreatePerdaDto, ReverterPerdaDto, SearchPerdaDto } from './dto/perda.dto';
import { PrismaService } from '../prisma/prisma.service';
import { intentionFingerprint } from '../common/utils/operational-intention';

const input = { pesoBruto: 0.125, motivo: MotivoPerda.AVARIA_COM_DESCARTE, justificativa: ' Descarte físico ', dataOperacional: '2026-12-12' };
describe('physical losses strict contracts', () => {
  it.each(['9.999999999999999999999', '29.999999999999999999999', '-1e-325'])('projects %s without overstating the exact balance', value => {
    const exact = new Prisma.Decimal(value), number = physicalNumber(exact);
    expect(Number.isFinite(number)).toBe(true);
    expect(new Prisma.Decimal(number).lte(exact)).toBe(true);
    expect(Prisma.Decimal.precision).toBe(20);
  });
  it('rejects an unrepresentable balance instead of emitting JSON infinity', () => {
    expect(() => physicalNumber(new Prisma.Decimal('1e400'))).toThrow();
  });
  it.each([0, -1, NaN, Infinity, -Infinity, '1', null])('rejects invalid weight %p', async pesoBruto => {
    expect((await validate(plainToInstance(CreatePerdaDto, { ...input, pesoBruto }))).length).toBeGreaterThan(0);
  });
  it.each(Object.values(MotivoPerda))('accepts actual physical motive %s with fractional kg', async motivo => {
    const dto = plainToInstance(CreatePerdaDto, { ...input, motivo });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.justificativa).toBe('Descarte físico');
    expect(dto.pesoBruto).toBe(0.125);
  });
  it.each(['AVARIA_COMERCIALIZAVEL', '', null, 'OUTRO'])('rejects motive %p', async motivo => {
    expect((await validate(plainToInstance(CreatePerdaDto, { ...input, motivo }))).length).toBeGreaterThan(0);
  });
  it.each(['', ' ', null, 'x'.repeat(2001)])('requires valid reversal justification %p', async justificativa => {
    expect((await validate(plainToInstance(ReverterPerdaDto, { justificativa }))).length).toBeGreaterThan(0);
  });
  it.each([{ page: '0' }, { page: '1.5' }, { pageSize: '101' }, { page: '21474837' }, { estado: 'PAGO' }, { dataInicio: 'ontem' }, { compraOrigemId: 'invalid' }])('rejects query %j', async query => {
    expect((await validate(plainToInstance(SearchPerdaDto, query))).length).toBeGreaterThan(0);
  });
  it('converts valid pagination and filters explicitly', async () => {
    const dto = plainToInstance(SearchPerdaDto, { page: '2', pageSize: '10', estado: EstadoPerda.REVERTIDA });
    expect(await validate(dto)).toHaveLength(0); expect(dto.page).toBe(2);
  });
  it.each([[], 1, {}, { operacaoRevisao: -1 }, { operacaoRevisao: 0, operacaoUpdatedAt: 'ontem' }])('rejects malformed reversal version %p', async versaoEsperada => {
    expect((await validate(plainToInstance(ReverterPerdaDto, { justificativa: 'Correção', versaoEsperada }))).length).toBeGreaterThan(0);
  });
  it('does not apply commercial defaults to loss fingerprints', () => {
    const type = TipoIntencaoOperacional.PERDA_CRIAR;
    expect(intentionFingerprint({ pesoBruto: 1 }, type)).not.toBe(intentionFingerprint({ pesoBruto: 1, freteTotal: 0, pesoDesconto: 0 }, type));
  });
  it('rejects arbitrary actor/state at service boundary before transaction', async () => {
    const transaction = jest.fn();
    const module = await Test.createTestingModule({ providers: [PerdasService, { provide: PrismaService, useValue: { $transaction: transaction } }] }).compile();
    try {
      const tampered = { ...input, estado: 'REVERTIDA' };
      await expect(module.get(PerdasService).create(tampered, 'actor', { requireKey: true })).rejects.toBeInstanceOf(BadRequestException);
      expect(transaction).not.toHaveBeenCalled();
    } finally { await module.close(); }
  });
});
