import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { consultaDaCentral, termosDaBusca } from './central.sql';
import { ConsultarCentralDto } from './dto';

const erros = (query: object) =>
  validate(plainToInstance(ConsultarCentralDto, query), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

describe('Central de Comprovantes', () => {
  it('ignora acento e caixa e separa as palavras', () => {
    expect(termosDaBusca('  JOÃO  Folha · 5377 ')).toEqual([
      'joao',
      'folha',
      '5377',
    ]);
    expect(termosDaBusca(undefined)).toEqual([]);
  });

  it('o texto pesquisado vai como parâmetro, com curingas escapados', () => {
    const sql = consultaDaCentral({ busca: "%_' or 1=1" }).total;
    expect(sql.sql).not.toContain('or 1=1');
    expect(sql.values).toContain("%\\%\\_'%");
  });

  it('só monta os textos pesquisáveis quando há pesquisa', () => {
    expect(consultaDaCentral({}).total.sql).not.toContain('pesquisaveis');
    expect(consultaDaCentral({ busca: 'a' }).total.sql).toContain(
      'pesquisaveis',
    );
  });

  it('aceita os filtros previstos e recusa o restante', async () => {
    expect(
      await erros({
        tipo: 'ESTORNOS',
        forma: 'PIX',
        de: '2026-12-01',
        ate: '2026-12-31',
        pagina: '2',
        limite: '50',
      }),
    ).toEqual([]);
    for (const query of [
      { tipo: 'TUDO' },
      { forma: 'CARTAO' },
      { de: '2026-02-30' },
      { de: '2026-12-01T00:00:00Z' },
      { limite: '51' },
      { pagina: '0' },
      { clienteId: '1' },
      { valor: '10' },
    ])
      expect(await erros(query)).toHaveLength(1);
  });
});
