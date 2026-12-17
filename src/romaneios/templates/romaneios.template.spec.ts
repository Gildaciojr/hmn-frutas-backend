import { situacaoFinanceira } from './documento-base';
import { buildCompraRomaneioTemplate } from './compra-romaneio.template';
import { buildVendaRomaneioTemplate } from './venda-romaneio.template';

const empresa = {
  nome: 'HMN FRUTAS',
  telefone: 'telefone',
  endereco: 'endereco',
  email: 'email',
  responsaveis: 'responsaveis',
};

/** Todo o texto impresso, sem a imagem do logotipo. */
function textos(no: unknown, saida: string[] = []): string[] {
  if (typeof no === 'string') saida.push(no);
  else if (Array.isArray(no)) no.forEach((item) => textos(item, saida));
  else if (no && typeof no === 'object') {
    for (const [chave, valor] of Object.entries(no)) {
      if (chave !== 'image' && typeof valor !== 'function') {
        textos(valor, saida);
      }
    }
  }
  return saida;
}
const imprimir = (documento: { content: unknown }) =>
  textos(documento.content)
    .join(' | ')
    .replace(/\u00a0/g, ' ');

const compra = {
  id: 'abcdef12-0000-0000-0000-000000000000',
  numeroFolha: '145',
  createdAt: new Date('2026-12-14T12:00:00Z'),
  dataCompra: new Date('2026-12-10T00:00:00Z'),
  fornecedor: { nome: 'Fornecedor Sintético' },
  kgBruto: 1000,
  kgLiquido: 970,
  precoKg: '0.87',
  totalBruto: '843.90',
  despesas: '10.00',
  valorTotal: '833.90',
  revisao: 3,
  transacoes: [],
};

const venda = {
  numeroRomaneio: '000001',
  numeroPedido: '000002',
  createdAt: new Date('2026-12-14T12:00:00Z'),
  dataVenda: new Date('2026-12-12T00:00:00Z'),
  cliente: { nome: 'Cliente Sintético', cpf: null, cnpj: null },
  compraOrigemNumeroFolha: '145',
  compraOrigem: { dataCompra: new Date('2026-12-10T00:00:00Z') },
  quantidadeKg: 500,
  pesoBruto: 500,
  pesoLiquido: 500,
  precoMelancia: '1.35',
  valorPorKg: '1.35',
  valorMelancia: '675.00',
  freteTotal: '75.00',
  icmsOutros: '0',
  valorTotal: '600.00',
  transacoes: [],
};

describe('situação financeira dos romaneios', () => {
  const hoje = '2026-12-14';

  it('soma em centavos, ignora cancelados e classifica sem recalcular', () => {
    const lida = situacaoFinanceira(
      [
        { valor: '0.10', valorPago: '0.10', valorRestante: '0' },
        { valor: '0.20', valorPago: '0', valorRestante: '0.20' },
        { valor: '99', statusFinanceiro: 'CANCELADO' },
      ],
      'pagamento',
      hoje,
    );
    expect([lida.total, lida.pago, lida.saldo]).toEqual([0.3, 0.1, 0.2]);
    expect(lida.situacao).toBe('Pagamento parcial');
  });

  it.each([
    [[], 'Sem título financeiro'],
    [[{ valor: 1, statusFinanceiro: 'CANCELADO' }], 'Título cancelado'],
    [[{ valor: 1, valorPago: 1, valorRestante: 0 }], 'Recebido'],
    [[{ valor: 1, vencimento: '2026-12-13' }], 'Recebimento vencido'],
    [[{ valor: 1, vencimento: '2026-12-14' }], 'Recebimento pendente'],
  ])('%j → %s', (titulos, situacao) => {
    expect(situacaoFinanceira(titulos, 'recebimento', hoje).situacao).toBe(
      situacao,
    );
  });
});

describe('romaneio de compra', () => {
  const impresso = imprimir(buildCompraRomaneioTemplate({ empresa, compra }));

  it('identifica a operação e a revisão', () => {
    expect(impresso).toContain('Comprovante de Carga — Particular de Compra');
    expect(impresso).toContain('Folha 145');
    expect(impresso).toContain('Revisão 3');
    expect(impresso).toContain('R$ 833,90');
  });

  it('não inventa frete, mão de obra, palha nem campos vazios', () => {
    for (const termo of [
      /frete/i,
      /mão de obra/i,
      /palha/i,
      /ICMS/,
      /Motorista/,
    ]) {
      expect(impresso).not.toMatch(termo);
    }
  });
});

describe('romaneio de venda', () => {
  const impresso = imprimir(buildVendaRomaneioTemplate({ empresa, venda }));

  it('traz somente os valores da venda', () => {
    expect(impresso).toContain('Comprovante de Carga — Particular de Venda');
    expect(impresso).toContain('R$ 600,00');
    expect(impresso).toContain('Valor do frete');
    expect(impresso).toContain('12/12/2026');
    for (const t of ['Data da compra', 'Carga de origem', '10/12/2026']) expect(impresso).not.toContain(t);
  });

  it('não expõe custo, total nem margem da compra de origem', () => {
    expect(impresso).not.toContain('833,90');
    expect(impresso).not.toContain('0,87');
    expect(impresso).not.toMatch(/margem|total da compra/i);
  });
});
