import { Prisma, StatusFinanceiro } from '@prisma/client';
import { projectNegotiatedTitles } from '../common/interceptors/negotiated-title.interceptor';
import {
  acordoSecao,
  situacaoFinanceira,
  type AcordoDocumento,
} from '../romaneios/templates/documento-base';
import { isSerializationFailure } from './financial-state';

const d = (v: number) => new Prisma.Decimal(v);
const acordo = (over: Partial<AcordoDocumento>): AcordoDocumento => ({
  id: 'aaaaaaaa-0000-0000-0000-000000000000',
  createdAt: new Date('2026-12-15T00:30:00.000Z'),
  saldoOriginal: d(1000),
  desconto: d(20),
  acrescimo: d(0),
  valorAcordado: d(980),
  titulo: { valorPago: d(0), valorRestante: d(980) },
  _count: { titulos: 1 },
  ...over,
});
const titulo = (a: AcordoDocumento) => ({
  valor: d(1000),
  valorPago: d(0),
  valorRestante: d(1000),
  statusFinanceiro: StatusFinanceiro.PENDENTE,
  substituidaPorAcordo: a,
});

describe('Lote 06-H — saldos de acordo', () => {
  it('não soma o título substituído ao saldo devido e informa o transferido', () => {
    const [original, obrigacao] = projectNegotiatedTitles([
      { substituidaPorAcordoId: 'a', valorRestante: d(1000), vencido: true },
      { substituidaPorAcordoId: null, valorRestante: d(980), vencido: false },
    ]) as unknown as Record<string, unknown>[];
    expect(Number(original.valorRestante)).toBe(0);
    expect(Number(original.saldoNegociado)).toBe(1000);
    expect(original.vencido).toBe(false);
    expect(Number(obrigacao.valorRestante)).toBe(980);
  });

  it('preserva instâncias (Decimal e Date) dentro de objetos aninhados', () => {
    const when = new Date();
    const out = projectNegotiatedTitles({ data: { total: d(5), when } });
    expect(out.data.total).toBeInstanceOf(Prisma.Decimal);
    expect(out.data.when).toBe(when);
  });

  it('acordo de uma operação mostra o saldo efetivo no romaneio', () => {
    const s = situacaoFinanceira([titulo(acordo({}))], 'pagamento');
    expect([s.total, s.pago, s.saldo, s.saldoEmAcordo]).toEqual([
      1000, 0, 980, 0,
    ]);
  });

  it('acordo de várias operações não rateia ajuste por romaneio', () => {
    const s = situacaoFinanceira(
      [titulo(acordo({ _count: { titulos: 2 } }))],
      'pagamento',
    );
    expect(s.saldo).toBe(0);
    expect(s.saldoEmAcordo).toBe(1000);
    expect(s.situacao).toBe('Acordo em aberto');
    expect(JSON.stringify(acordoSecao(s))).toContain('não é rateado');
  });

  it('desconto integral aparece como extinção, não como pagamento', () => {
    const s = situacaoFinanceira(
      [
        titulo(
          acordo({ desconto: d(1000), valorAcordado: d(0), titulo: null }),
        ),
      ],
      'pagamento',
    );
    expect(s.pago).toBe(0);
    expect(s.situacao).toBe('Extinto por ajuste comercial');
  });

  it('data do acordo no documento segue o dia de São Paulo', () => {
    const s = situacaoFinanceira([titulo(acordo({}))], 'pagamento');
    expect(JSON.stringify(acordoSecao(s))).toContain('14/12/2026');
  });

  it('repete a transação quando o adapter informa conflito em consulta direta', () => {
    const cause = { kind: 'TransactionWriteConflict', originalCode: '40001' };
    const adapter = Object.assign(new Error('conflito', { cause }), {
      name: 'DriverAdapterError',
    });
    const error = new Prisma.PrismaClientKnownRequestError('raw', {
      code: 'P2010',
      clientVersion: '7',
      meta: { driverAdapterError: adapter },
    });
    expect(isSerializationFailure(error)).toBe(true);
  });
});
