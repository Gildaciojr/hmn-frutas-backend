import {
  diasAteVencimento,
  getBusinessTodayYmd,
  getOperationalDateRange,
  parseOperationalDate,
  formatOperationalDate,
} from './report-period';

describe('operational civil dates', () => {
  it('preserves 01/10 without shifting it to September', () => {
    expect(parseOperationalDate('2026-10-01').toISOString()).toBe(
      '2026-10-01T00:00:00.000Z',
    );
  });

  it.each([
    ['2026-10-01', '2026-10-02'],
    ['2026-10-31', '2026-11-01'],
    ['2026-12-31', '2027-01-01'],
    ['2028-02-29', '2028-03-01'],
  ])('uses the exclusive next day for %s', (day, next) => {
    const range = getOperationalDateRange(day, day);
    expect(range.gte?.toISOString()).toBe(`${day}T00:00:00.000Z`);
    expect(range.lt?.toISOString()).toBe(`${next}T00:00:00.000Z`);
    const lastMillisecond = new Date(`${day}T23:59:59.999Z`);
    expect(lastMillisecond.getTime()).toBeLessThan(range.lt!.getTime());
    expect(new Date(`${next}T00:00:00.000Z`).getTime()).toBe(
      range.lt!.getTime(),
    );
  });

  it.each(['2026-02-29', '2026-04-31', '2026-13-01', '01/10/2026', ''])(
    'rejects invalid civil date %s',
    (date) => expect(() => parseOperationalDate(date)).toThrow(),
  );

  it('rejects an inverted interval and accepts open boundaries', () => {
    expect(() => getOperationalDateRange('2026-10-02', '2026-10-01')).toThrow();
    expect(
      getOperationalDateRange(undefined, '2026-10-01').gte,
    ).toBeUndefined();
    expect(getOperationalDateRange('2026-10-01').lt).toBeUndefined();
  });

  it('finds today in São Paulo independently of UTC date', () => {
    expect(getBusinessTodayYmd(new Date('2026-10-02T01:00:00Z'))).toBe(
      '2026-10-01',
    );
    expect(getBusinessTodayYmd(new Date('2027-01-01T02:00:00Z'))).toBe(
      '2026-12-31',
    );
  });
});

describe('civil date presentation', () => {
  it.each(['2026-12-10', '2026-12-31', '2027-01-01', '2028-02-29'])(
    'retains the stored civil day %s',
    (day) => {
      const expected =
        day.slice(8, 10) + '/' + day.slice(5, 7) + '/' + day.slice(0, 4);
      expect(formatOperationalDate(new Date(day + 'T00:00:00Z'))).toBe(
        expected,
      );
      expect(formatOperationalDate(day + 'T00:00:00.000Z')).toBe(expected);
    },
  );
});

describe('dias até o vencimento em qualquer fuso do servidor', () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });
  it.each(['UTC', 'America/Sao_Paulo', 'Asia/Tokyo', 'Pacific/Honolulu'])(
    'usa o dia civil de São Paulo com o servidor em %s',
    (fuso) => {
      process.env.TZ = fuso;
      // 23h30 de 18/12 em São Paulo já é 19/12 em UTC.
      const noite = new Date('2026-12-19T02:30:00.000Z');
      const dia = (d: string) =>
        diasAteVencimento(new Date(`${d}T00:00:00.000Z`), noite);
      expect([
        dia('2026-12-17'),
        dia('2026-12-18'),
        dia('2026-12-19'),
        dia('2026-12-25'),
      ]).toEqual([-1, 0, 1, 7]);
    },
  );
});
