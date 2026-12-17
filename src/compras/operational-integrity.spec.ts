import { Test } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ValidationPipe,
  UnauthorizedException,
} from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ModeloCaminhao,
  Prisma,
  StatusFinanceiro,
  TipoDescontoCompra,
  TipoTransacao,
} from '@prisma/client';
import type { PagamentoTransacao, Transacao } from '@prisma/client';
import { ComprasService } from './compras.service';
import { VendasService } from '../vendas/vendas.service';
import { ComprasController } from './compras.controller';
import { VendasController } from '../vendas/vendas.controller';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCompraDto } from './dto/create-compra.dto';
import { CreateVendaDto } from '../vendas/dto/create-venda.dto';
import { UpdateCompraDto } from './dto/update-compra.dto';
import { UpdateVendaDto } from '../vendas/dto/update-venda.dto';
import { ConfirmacaoComercial as Confirmation } from '../common/utils/commercial-confirmation';
import { AlertasController } from '../alertas/alertas.controller';
import { AlertasService } from '../alertas/alertas.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import request from 'supertest';
import { Server } from 'node:http';

const d = (value: number | string): Prisma.Decimal => new Prisma.Decimal(value);
const user = { id: 'operator', nome: 'Teste isolado' };
const buy: CreateCompraDto = {
  fornecedorId: 'supplier',
  fazendaFornecedorId: 'farm',
  dataCompra: '2026-12-10',
  modeloCaminhao: ModeloCaminhao.TRUCK,
  placa: 'ABC1234',
  numeroFolha: '1',
  kgBruto: 10024,
  quantidadeFrutas: 1000,
  precoKg: 2,
  tipoDesconto: TipoDescontoCompra.AUTOMATICO_MODELO,
};
const sell: CreateVendaDto = {
  numeroPedido: '1',
  numeroRomaneio: '1',
  pesoBruto: 1000.75,
  pesoDesconto: 100.25,
  quantidadeFrutas: 100,
  precoMelancia: 2,
  freteTotal: 100,
};
function title(
  value: number,
): Transacao & { pagamentos: PagamentoTransacao[] } {
  return {
    acordoOrigemId: null,
    valorBaixado: new Prisma.Decimal(0),
    baixadoEm: null,
    baixaMotivo: null,
    valorExcedente: new Prisma.Decimal(0),
    valorOriginal: null,
    substituidaPorAcordoId: null,
    id: 'title',
    revisao: 0,
    clienteId: null,
    fornecedorId: 'supplier',
    tipo: TipoTransacao.SAIDA,
    valor: d(value),
    valorPago: d(0),
    valorRestante: d(value),
    statusFinanceiro: StatusFinanceiro.PENDENTE,
    formaPagamento: null,
    vencimento: null,
    pagoEm: null,
    referencia: null,
    descricao: null,
    observacoes: null,
    compraId: 'purchase',
    vendaId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    pagamentos: [],
  };
}
function purchase() {
  return {
    ...buy,
    dataCompra: new Date(buy.dataCompra),
    id: 'purchase',
    status: 'FECHADA',
    clienteId: null,
    mediaFruta: 10,
    descontoPercentualAplicado: null,
    descontoKgManual: null,
    descontoKgCalculado: 1200.48,
    kgLiquido: 8823.52,
    kgDescontado: 1199.99,
    descontoKg: 7,
    descontoValor: 3,
    totalBruto: d('17647.04'),
    precoKg: d(2),
    despesas: d(0),
    valorTotal: d(17000),
    transacoes: [title(17000)],
  };
}
function sale() {
  return {
    ...sell,
    dataVenda: new Date('2026-12-10'),
    id: 'sale',
    clienteId: null,
    status: 'ABERTA',
    compraOrigemId: null,
    pesoLiquido: 900.5,
    quantidadeKg: 899.99,
    valorPorKg: d('1.75'),
    mediaFruta: 10,
    precoMelancia: d(2),
    freteTotal: d(100),
    valorMelancia: d(1750),
    valorTotal: d(1650),
    transacoes: [
      {
        ...title(1650),
        tipo: TipoTransacao.ENTRADA,
        compraId: null,
        vendaId: 'sale',
      },
    ],
  };
}
function makeTx() {
  const tx = {
    $queryRaw: jest.fn(),
    cliente: { findUnique: jest.fn(() => Promise.resolve(null)) },
    fornecedor: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          id: 'supplier',
          nome: 'Fornecedor',
          telefone: null,
        }),
      ),
    },
    fazendaFornecedor: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          id: 'farm',
          fornecedorId: 'supplier',
        }),
      ),
    },
    compra: {
      findUnique: jest.fn(() => Promise.resolve(purchase())),
      findFirst: jest.fn(() => Promise.resolve(null)),
      findMany: jest.fn(() => Promise.resolve([])),
      aggregate: jest.fn(() => Promise.resolve({ _sum: { kgBruto: 100000 } })),
      create: jest.fn(({ data }: Prisma.CompraCreateArgs) =>
        Promise.resolve({
          id: 'purchase',
          ...data,
        }),
      ),
      update: jest.fn(({ data }: Prisma.CompraUpdateArgs) =>
        Promise.resolve({
          ...purchase(),
          ...data,
        }),
      ),
    },
    venda: {
      findUnique: jest.fn(() => Promise.resolve(sale())),
      findFirst: jest.fn(() => Promise.resolve(null)),
      findMany: jest.fn(() => Promise.resolve([])),
      aggregate: jest.fn(() => Promise.resolve({ _sum: { pesoBruto: 0 } })),
      create: jest.fn(({ data }: Prisma.VendaCreateArgs) =>
        Promise.resolve({
          id: 'sale',
          ...data,
        }),
      ),
      update: jest.fn(({ data }: Prisma.VendaUpdateArgs) =>
        Promise.resolve({
          ...sale(),
          ...data,
        }),
      ),
    },
    transacao: {
      create: jest.fn(({ data }: Prisma.TransacaoCreateArgs) =>
        Promise.resolve(data),
      ),
      update: jest.fn(({ data }: Prisma.TransacaoUpdateArgs) =>
        Promise.resolve(data),
      ),
    },
  };
  tx.$queryRaw.mockImplementation(async (query: Prisma.Sql) => {
    if (query.text.includes('hmn_document_number')) return [{ number: query.values[1] ?? '000001' }];
    if (query.text.includes('AS weight')) return [{ weight: d(0) }];
    const purchases = await tx.compra.aggregate();
    const sales = await tx.venda.aggregate();
    return [{ balance: d(purchases._sum.kgBruto).sub(sales._sum.pesoBruto) }];
  });
  return tx;
}
type Tx = ReturnType<typeof makeTx>;
function makeTransaction(tx: Tx) {
  return jest.fn(
    (
      work: (client: Tx) => Promise<unknown>,
      _options?: { isolationLevel: string },
    ) => {
      expect(_options).toEqual({ isolationLevel: 'Serializable' });
      return work(tx);
    },
  );
}
describe('Release 00.1 — operational integrity, isolated Prisma doubles', () => {
  let tx: Tx;
  let transaction: ReturnType<typeof makeTransaction>;
  let compras: ComprasService;
  let vendas: VendasService;
  beforeEach(async () => {
    tx = makeTx();
    transaction = makeTransaction(tx);
    const module = await Test.createTestingModule({
      providers: [
        ComprasService,
        VendasService,
        { provide: PrismaService, useValue: { $transaction: transaction } },
      ],
    }).compile();
    compras = module.get(ComprasService);
    vendas = module.get(VendasService);
  });
  it.each([
    { mediaFruta: 42 },
    { descontoKgCalculado: 1 },
    { kgLiquido: 999999 },
    { totalBruto: 1 },
    { valorTotal: -10 },
    { quantidadeFrutas: 1.5 },
    { quantidadeFrutas: 2147483648 },
    { kgBruto: Infinity },
    { precoKg: NaN },
    { precoKg: 1.235 },
  ])('rejects adulterated purchase before writes %j', async (payload) => {
    await expect(
      compras.create({ ...buy, ...payload }, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.compra.create).not.toHaveBeenCalled();
    expect(tx.transacao.create).not.toHaveBeenCalled();
  });
  it.each([
    [TipoDescontoCompra.AUTOMATICO_MODELO, {}, 1200.48],
    [TipoDescontoCompra.PERCENTUAL, { descontoPercentualAplicado: 5 }, 501.2],
    [TipoDescontoCompra.MANUAL_KG, { descontoKgManual: 125.25 }, 125.25],
  ])(
    'preserves discount coefficients: %s',
    async (tipoDesconto, fields, expected) => {
      const result = await compras.create(
        { ...buy, tipoDesconto, ...fields },
        user,
      );
      expect(result.descontoKgCalculado).toBe(expected);
      expect(tx.transacao.create.mock.calls[0][0].data.valor).toEqual(
        result.valorTotal,
      );
    },
  );
  it('preserves explicit legacy purchase negotiation at creation', async () => {
    expect(
      (await compras.create({ ...buy, valorTotal: 17000 }, user)).valorTotal.eq(
        17000,
      ),
    ).toBe(true);
  });
  it.each([
    { pesoLiquido: 2000 },
    { pesoDesconto: 1100 },
    { pesoDesconto: -1 },
    { valorMelancia: 1 },
    { valorTotal: 1 },
    { freteTotal: 999999 },
    { pesoBruto: Infinity },
    { quantidadeFrutas: 1.5 },
    { freteTotal: NaN },
    { precoMelancia: 1.235 },
  ])('rejects invalid sale before writes %j', async (fields) => {
    await expect(
      vendas.create({ ...sell, ...fields }, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.venda.create).not.toHaveBeenCalled();
    expect(tx.transacao.create).not.toHaveBeenCalled();
  });
  it('negotiates merchandise explicitly, derives total, and keeps CIF/FOB formula', async () => {
    const result = await vendas.create(
      {
        ...sell,
        confirmacaoComercial: Confirmation.NEGOCIAR,
        valorMelancia: 1750,
      },
      user,
    );
    expect(result.valorTotal.eq(1650)).toBe(true);
    expect(tx.transacao.create.mock.calls[0][0].data.valor).toEqual(
      result.valorTotal,
    );
    expect(tx.venda.create.mock.calls[0][0].data).not.toHaveProperty(
      'confirmacaoComercial',
    );
  });
  it('rejects independent negotiated sale total', async () => {
    await expect(
      vendas.create(
        {
          ...sell,
          confirmacaoComercial: Confirmation.NEGOCIAR,
          valorMelancia: 1750,
          valorTotal: 1700,
        },
        user,
      ),
    ).rejects.toThrow('Valor total incompatível');
  });
  it('preserves purchase negotiation and title on metadata edit', async () => {
    const result = await compras.update('purchase', {
      observacoes: 'Somente observação',
      valorTotal: 17000,
    });
    expect(result.valorTotal.eq(17000)).toBe(true);
    expect(result.totalBruto.eq('17647.04')).toBe(true);
    expect(result.kgDescontado).toBe(1199.99);
    expect(result.descontoKg).toBe(7);
    expect(result.descontoValor).toBe(3);
    // Descriptive edits preserve every financial field, revision and timestamp.
    expect(tx.transacao.update).not.toHaveBeenCalled();
  });
  it('preserves fractional purchase weight on metadata edit', async () => {
    tx.compra.findUnique.mockResolvedValue({ ...purchase(), kgBruto: 1000.75 });
    expect(
      (await compras.update('purchase', { observacoes: 'Nota' })).kgBruto,
    ).toBe(1000.75);
  });
  it('preserves negotiated sale, fractions and title on metadata edit', async () => {
    const result = await vendas.update('sale', {
      observacoes: 'Somente observação',
    });
    expect(result.pesoBruto).toBe(1000.75);
    expect(result.pesoDesconto).toBe(100.25);
    expect(result.valorMelancia.eq(1750)).toBe(true);
    expect(result.valorTotal.eq(1650)).toBe(true);
    expect(result.quantidadeKg).toBe(899.99);
    expect(result.valorPorKg.eq('1.75')).toBe(true);
    // Descriptive edits preserve every financial field, revision and timestamp.
    expect(tx.transacao.update).not.toHaveBeenCalled();
  });
  it.each([
    Confirmation.MANTER,
    Confirmation.RECALCULAR,
    Confirmation.NEGOCIAR,
  ])(
    'requires explicit intent for changed purchase: %s',
    async (confirmation) => {
      const result = await compras.update('purchase', {
        precoKg: 3,
        confirmacaoComercial: confirmation,
        ...(confirmation === Confirmation.NEGOCIAR
          ? { valorTotal: 18000 }
          : {}),
      });
      const expected =
        confirmation === Confirmation.MANTER
          ? d(17000)
          : confirmation === Confirmation.NEGOCIAR
            ? d(18000)
            : d('26470.56');
      expect(result.valorTotal.eq(expected)).toBe(true);
      expect(tx.transacao.update.mock.calls[0][0].data.valor).toEqual(expected);
    },
  );
  it.each([
    Confirmation.MANTER,
    Confirmation.RECALCULAR,
    Confirmation.NEGOCIAR,
  ])(
    'uses stored merchandise or explicit intent for changed sale: %s',
    async (confirmation) => {
      const result = await vendas.update('sale', {
        precoMelancia: 3,
        confirmacaoComercial: confirmation,
        ...(confirmation === Confirmation.NEGOCIAR
          ? { valorMelancia: 1900 }
          : {}),
      });
      const expected =
        confirmation === Confirmation.MANTER
          ? d(1750)
          : confirmation === Confirmation.NEGOCIAR
            ? d(1900)
            : d('2701.5');
      expect(result.valorMelancia.eq(expected)).toBe(true);
      expect(result.valorTotal.eq(expected.sub(100))).toBe(true);
    },
  );
  it('does not trust frontend previous values for MANTER', async () => {
    expect(
      (
        await compras.update('purchase', {
          precoKg: 3,
          confirmacaoComercial: Confirmation.MANTER,
          valorTotal: 1,
        })
      ).valorTotal.eq(17000),
    ).toBe(true);
    expect(
      (
        await vendas.update('sale', {
          precoMelancia: 3,
          confirmacaoComercial: Confirmation.MANTER,
          valorMelancia: 1,
        })
      ).valorMelancia.eq(1750),
    ).toBe(true);
  });
  it('blocks legacy base edits without confirmation, but accepts equal normalized bases', async () => {
    await expect(
      compras.update('purchase', { precoKg: 3 }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      vendas.update('sale', { precoMelancia: 3 }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      compras.update('purchase', { precoKg: 2, kgBruto: 10024 }),
    ).resolves.toBeDefined();
    await expect(
      vendas.update('sale', { precoMelancia: 2, pesoBruto: 1000.75 }),
    ).resolves.toBeDefined();
  });
  it('requires an explicit valid negotiated value', async () => {
    await expect(
      compras.update('purchase', {
        confirmacaoComercial: Confirmation.NEGOCIAR,
      }),
    ).rejects.toThrow('valor comercial explícito');
    await expect(
      vendas.update('sale', {
        confirmacaoComercial: Confirmation.NEGOCIAR,
        valorMelancia: -1,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('RECALCULAR recomputes the purchase chain even when only the command changes', async () => {
    tx.compra.findUnique.mockResolvedValue({ ...purchase(), totalBruto: d(12345), kgLiquido: 1, mediaFruta: 42 });
    const result = await compras.update('purchase', { confirmacaoComercial: Confirmation.RECALCULAR });
    expect(result.kgLiquido).toBe(8823.52);
    expect(result.totalBruto.eq('17647.04')).toBe(true);
    expect(result.valorTotal.eq('17647.04')).toBe(true);
    expect(result.mediaFruta).toBe(10);
  });
  it('RECALCULAR sale does not reuse a historical net weight', async () => {
    tx.venda.findUnique.mockResolvedValue({ ...sale(), pesoLiquido: 800 });
    const result = await vendas.update('sale', { confirmacaoComercial: Confirmation.RECALCULAR });
    expect(result.pesoLiquido).toBe(900.5);
    expect(result.valorMelancia.eq(1801)).toBe(true);
    expect(result.quantidadeKg).toBe(900.5);
    expect(result.valorPorKg.eq(2)).toBe(true);
  });
  it('metadata does not reconcile a divergent title or reset its historical due date', async () => {
    const oldTitle = { ...title(16000), vencimento: new Date('2027-01-15') };
    tx.compra.findUnique.mockResolvedValue({ ...purchase(), transacoes: [oldTitle] });
    await compras.update('purchase', { observacoes: 'Somente nota', dataCompra: '2026-12-10' });
    // Descriptive edits preserve every financial field, revision and timestamp.
    expect(tx.transacao.update).not.toHaveBeenCalled();
    await expect(compras.update('purchase', { precoKg: 3, confirmacaoComercial: Confirmation.RECALCULAR })).rejects.toThrow('Divergência');
  });
  it.each(['icmsOutros','precoFinal','precoMercado','precoFrete','descontoFruta','descontoValor'])('validates Decimal(10,2) input %s without adding it to formulas', async (field) => {
    await expect(vendas.update('sale', { [field]: 100000000 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(vendas.update('sale', { [field]: 0.005 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(vendas.update('sale', { [field]: -1 })).rejects.toBeInstanceOf(BadRequestException);
  });
  it.each(['despesas','totalBruto','valorTotal'])('validates explicit purchase Decimal(12,2) input %s', async (field) => {
    await expect(compras.update('purchase', { [field]: 10000000000 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(compras.update('purchase', { [field]: 0.005 })).rejects.toBeInstanceOf(BadRequestException);
  });
  it('rejects null/nonfinite numeric HTTP inputs through the service before writes', async () => {
    const malformedBuy = plainToInstance(CreateCompraDto, {
      ...buy,
      valorTotal: null,
    });
    const malformedSell = plainToInstance(CreateVendaDto, {
      ...sell,
      valorMelancia: null,
    });
    await expect(compras.create(malformedBuy, user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(vendas.create(malformedSell, user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.transacao.create).not.toHaveBeenCalled();
  });
  it.each([
    { mediaFruta: 42 },
    { kgLiquido: 999999 },
    { descontoKgCalculado: 2 },
    { totalBruto: 1 },
    { valorTotal: -1 },
  ])('rejects adulterated purchase edits %j', async (payload) => {
    await expect(compras.update('purchase', payload)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.compra.update).not.toHaveBeenCalled();
  });
  it.each([
    { pesoLiquido: 2000 },
    { pesoDesconto: 1100 },
    { mediaFruta: 42 },
    { valorMelancia: 1 },
    { valorTotal: 1 },
  ])('rejects adulterated sale edits %j', async (payload) => {
    await expect(vendas.update('sale', payload)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.venda.update).not.toHaveBeenCalled();
  });
  it('does not allow confirmation to bypass stock availability', async () => {
    tx.compra.aggregate.mockResolvedValue({ _sum: { kgBruto: 1 } });
    await expect(
      vendas.update('sale', {
        pesoBruto: 2000,
        confirmacaoComercial: Confirmation.MANTER,
      }),
    ).rejects.toThrow('Estoque insuficiente');
    expect(tx.venda.update).not.toHaveBeenCalled();
  });
  it('MANTER and missing NEGOCIAR values are invalid on creation', async () => {
    await expect(
      vendas.create(
        { ...sell, confirmacaoComercial: Confirmation.MANTER },
        user,
      ),
    ).rejects.toThrow('operação existente');
    await expect(
      compras.create(
        { ...buy, confirmacaoComercial: Confirmation.NEGOCIAR },
        user,
      ),
    ).rejects.toThrow('valor comercial explícito');
  });
  it('RECALCULAR derives its value even when an override is submitted', async () => {
    const result = await vendas.update('sale', {
      precoMelancia: 3,
      confirmacaoComercial: Confirmation.RECALCULAR,
      valorMelancia: 1,
    });
    expect(result.valorMelancia.eq('2701.5')).toBe(true);
  });
  it('no longer blocks edits solely because of payments (06IJ.9)', async () => {
    const paid = {
      ...title(17000),
      valorPago: d(1),
      valorRestante: d(16999),
      statusFinanceiro: StatusFinanceiro.PARCIAL,
      pagamentos: [{ valor: d(1) }],
    };
    // Payment doubles are passed through the provider, never asserted as Prisma records.
    const module = await Test.createTestingModule({
      providers: [
        ComprasService,
        VendasService,
        {
          provide: PrismaService,
          useValue: {
            $transaction: (work: (client: unknown) => Promise<unknown>) =>
              work({
                ...tx,
                compra: {
                  ...tx.compra,
                  findUnique: () =>
                    Promise.resolve({
                      ...purchase(),
                      transacoes: [paid],
                    }),
                },
                venda: {
                  ...tx.venda,
                  findUnique: () =>
                    Promise.resolve({
                      ...sale(),
                      transacoes: [
                        { ...paid, valor: d(1650), valorRestante: d(1649) },
                      ],
                    }),
                },
              }),
          },
        },
      ],
    }).compile();
    for (const confirmation of Object.values(Confirmation)) {
      const compraErro = await module
        .get(ComprasService)
        .update('purchase', { confirmacaoComercial: confirmation })
        .then(() => '', (error: Error) => error.message);
      const vendaErro = await module
        .get(VendasService)
        .update('sale', { confirmacaoComercial: confirmation })
        .then(() => '', (error: Error) => error.message);
      expect(compraErro).not.toContain('não pode ser editada');
      expect(vendaErro).not.toContain('não pode ser editada');
    }
  });
  it('propagates title failure inside the same serializable transaction', async () => {
    tx.transacao.create.mockRejectedValueOnce(new Error('title failure'));
    await expect(vendas.create(sell, user)).rejects.toThrow('title failure');
    expect(transaction.mock.calls[0][1]).toEqual({
      isolationLevel: 'Serializable',
    });
  });
  it('retries serialization conflicts without using another service transaction', async () => {
    transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('conflict', {
        code: 'P2034',
        clientVersion: '7.8.0',
      }),
    );
    await expect(compras.create(buy, user)).resolves.toBeDefined();
    expect(transaction).toHaveBeenCalledTimes(2);
  });
});

describe('Release 00.1 — HTTP DTO compatibility and isolated alert authorization evidence', () => {
  it.each([CreateCompraDto, UpdateCompraDto, CreateVendaDto, UpdateVendaDto])(
    'validates the additive intent enum: %p',
    async (Dto) => {
      const invalid = plainToInstance<object, object>(Dto, {
        ...buy,
        ...sell,
        confirmacaoComercial: 'INVALID',
      });
      expect(
        (await validate(invalid)).some(
          (error) => error.property === 'confirmacaoComercial',
        ),
      ).toBe(true);
    },
  );
  it('keeps existing route roots and accepts old valid payloads without intent', async () => {
    expect(Reflect.getMetadata(PATH_METADATA, ComprasController)).toBe(
      'compras',
    );
    expect(Reflect.getMetadata(PATH_METADATA, VendasController)).toBe('vendas');
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    await expect(
      pipe.transform(buy, { type: 'body', metatype: CreateCompraDto }),
    ).resolves.toMatchObject(buy);
    await expect(
      pipe.transform(sell, { type: 'body', metatype: CreateVendaDto }),
    ).resolves.toMatchObject(sell);
  });
  it('rejects fractional counts through the HTTP DTO', async () => {
    const payloads: object[] = [
      plainToInstance(CreateCompraDto, { ...buy, quantidadeFrutas: 1.5 }),
      plainToInstance(CreateVendaDto, { ...sell, quantidadeFrutas: 1.5 }),
    ];
    for (const payload of payloads) {
      expect(
        (await validate(payload)).some(
          (error) => error.property === 'quantidadeFrutas',
        ),
      ).toBe(true);
    }
  });
  it('preserves alert service delegation and declares the existing JWT guard', async () => {
    const findAll = jest.fn(() => Promise.resolve([]));
    const module = await Test.createTestingModule({
      controllers: [AlertasController],
      providers: [{ provide: AlertasService, useValue: { findAll } }],
    }).compile();
    const guards: unknown = Reflect.getMetadata(GUARDS_METADATA, AlertasController);
    expect(guards).toContain(JwtAuthGuard);
    await module.get(AlertasController).findAll();
    expect(findAll).toHaveBeenCalled();
  });
  it('applies the declared JWT guard to both alert HTTP methods', async () => {
    const module = await Test.createTestingModule({
      controllers: [AlertasController],
      providers: [
        {
          provide: AlertasService,
          useValue: {
            findAll: () => Promise.resolve([]),
            marcarComoLido: (id: string) => Promise.resolve({ id, lido: true }),
          },
        },
      ],
    }).overrideGuard(JwtAuthGuard).useValue({ canActivate: () => { throw new UnauthorizedException(); } }).compile();
    const app = module.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    try {
      const server: unknown = app.getHttpServer();
      if (!(server instanceof Server))
        throw new Error('Expected isolated HTTP server');
      await request(server).get('/api/alertas').expect(401);
      await request(server)
        .patch('/api/alertas/test/lido')
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
