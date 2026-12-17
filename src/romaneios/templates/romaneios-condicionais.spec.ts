import fs from 'node:fs';
import path from 'node:path';
import PdfPrinter from 'pdfmake';
import { Prisma } from '@prisma/client';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import {
  buildCompraRomaneioTemplate,
  type CompraRomaneioCompra,
} from './compra-romaneio.template';
import {
  buildVendaRomaneioTemplate,
  type VendaRomaneioData,
} from './venda-romaneio.template';

const empresa = {
  nome: 'HMN FRUTAS',
  telefone: 'Empresa sintética',
  endereco: 'Uruana/GO',
  email: 'sintetico@example.test',
  responsaveis: 'Operador sintético',
};
const compra: CompraRomaneioCompra = {
  id: 'abcdef12-0000-0000-0000-000000000000',
  numeroFolha: '145',
  createdAt: new Date('2026-12-14T12:00:00Z'),
  dataCompra: '2026-12-10',
  fornecedor: { nome: 'Fornecedor Sintético' },
  fazendaFornecedor: { nome: 'Fazenda Sintética' },
  kgBruto: 1000,
  kgLiquido: 970,
  descontoKgCalculado: 30,
  quantidadeFrutas: 200,
  mediaFruta: 4.85,
  precoKg: '0.87',
  totalBruto: '843.90',
  despesas: '10.00',
  valorTotal: '833.90',
  placa: 'ABC1D23',
  modeloCaminhao: 'TRUCK',
  revisao: 3,
  usuarioResponsavelNome: 'Responsável Sintético',
  icmsNoCalculo: true,
  transacoes: [
    {
      id: 'titulo-compra',
      valor: '833.90',
      valorPago: '0',
      valorRestante: '833.90',
    },
  ],
};
const venda: VendaRomaneioData['venda'] = {
  numeroRomaneio: '000001',
  numeroPedido: '000002',
  createdAt: new Date('2026-12-14T12:00:00Z'),
  cliente: { nome: 'Cliente Sintético' },
  compraOrigemNumeroFolha: '145',
  revisao: 3,
  quantidadeKg: 500,
  pesoBruto: 530,
  pesoDesconto: 30,
  pesoLiquido: 500,
  quantidadeFrutas: 100,
  mediaFruta: 5,
  precoMelancia: '1.35',
  valorPorKg: '1.35',
  valorMelancia: '675.00',
  freteTotal: '75.00',
  tipoFrete: 'CIF',
  valorTotal: '600.00',
  placa: 'ABC1D23',
  usuarioResponsavelNome: 'Responsável Sintético',
  icmsNoCalculo: true,
  transacoes: [{ valor: '600.00', valorPago: '0', valorRestante: '600.00' }],
};
const notas =
  'Entrega conferida — atenção à pesagem.\nSão João & café: ação, ç, nº 42.';
const extensas = Array.from(
  { length: 105 },
  (_, i) =>
    `Linha ${String(i + 1).padStart(3, '0')}: São João, ação e café; conferir a carga e preservar a observação integral.`,
).join('\n');
interface Caso {
  id: string;
  icms?: unknown;
  notas?: string | null;
  historico?: boolean;
  negociado?: boolean;
  temIcms: boolean;
  temNotas: boolean;
}
const casos: Caso[] = [
  { id: '01-ausentes', temIcms: false, temNotas: false },
  { id: '02-zero-vazio', icms: 0, notas: '', temIcms: false, temNotas: false },
  {
    id: '03-zero-espacos',
    icms: '0.00',
    notas: ' \n\t ',
    temIcms: false,
    temNotas: false,
  },
  {
    id: '04-somente-icms',
    icms: 25.5,
    notas: '',
    temIcms: true,
    temNotas: false,
  },
  { id: '05-somente-observacoes', notas, temIcms: false, temNotas: true },
  { id: '06-ambos', icms: '25.50', notas, temIcms: true, temNotas: true },
  {
    id: '07-extensas',
    icms: new Prisma.Decimal('25.50'),
    notas: extensas,
    temIcms: true,
    temNotas: true,
  },
  {
    id: '08-historico-vazio',
    icms: null,
    notas: null,
    historico: true,
    temIcms: false,
    temNotas: false,
  },
  {
    id: '09-historico-preenchido',
    icms: new Prisma.Decimal('25.50'),
    notas,
    historico: true,
    temIcms: true,
    temNotas: true,
  },
  {
    id: '10-negociado',
    icms: '25.50',
    notas,
    negociado: true,
    temIcms: true,
    temNotas: true,
  },
  {
    id: '11-decimal-zero',
    icms: new Prisma.Decimal('0.00'),
    notas: null,
    temIcms: false,
    temNotas: false,
  },
  {
    id: '12-negativo-historico',
    icms: '-25.50',
    historico: true,
    temIcms: true,
    temNotas: false,
  },
  { id: '13-nao-finito', icms: Infinity, temIcms: false, temNotas: false },
  { id: '14-invalido', icms: 'invalido', temIcms: false, temNotas: false },
];
const financeiros = {
  sem: [],
  parcial: [
    {
      id: 'titulo-parcial',
      valor: '500.00',
      valorPago: '200.00',
      valorRestante: '300.00',
      vencimento: '2026-12-30',
    },
  ],
  pago: [
    {
      id: 'titulo-pago',
      valor: '500.00',
      valorPago: '500.00',
      valorRestante: '0',
      vencimento: '2026-12-20',
      statusFinanceiro: 'PAGO',
    },
  ],
};
const ciclo = ['sem', 'parcial', 'pago'] as const;
const PROIBIDOS = [
  'FINANCEIRO',
  'Valor pago',
  'Valor recebido',
  'Saldo a pagar',
  'Saldo a receber',
  'Saldo no acordo',
  'Situação',
  'Vencimento',
  'Pago',
  'Pendente',
  'Parcial',
  'Sem título financeiro',
];
function textos(no: unknown): string[] {
  if (typeof no === 'string') return [no];
  if (Array.isArray(no)) return no.flatMap((item: unknown) => textos(item));
  if (no && typeof no === 'object')
    return Object.entries(no).flatMap(([key, value]) =>
      key === 'image' || typeof value === 'function' ? [] : textos(value),
    );
  return [];
}
const PdfPrinterClass = PdfPrinter as unknown as {
  new (fonts: Record<string, unknown>): {
    createPdfKitDocument: (
      docDefinition: TDocumentDefinitions,
    ) => NodeJS.ReadableStream & { end(): void };
  };
};
async function pdf(def: TDocumentDefinitions): Promise<Buffer> {
  const printer = new PdfPrinterClass({
    Roboto: {
      normal: 'Helvetica',
      bold: 'Helvetica-Bold',
      italics: 'Helvetica-Oblique',
      bolditalics: 'Helvetica-BoldOblique',
    },
  });
  const doc = printer.createPdfKitDocument(def);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}
for (const tipo of ['compra', 'venda'] as const) {
  describe(`romaneio condicional real: ${tipo}`, () => {
    it.each(casos.map((caso, i) => ({ ...caso, fin: ciclo[i % 3] })))(
      '$id',
      async (caso) => {
        const total = caso.negociado
          ? '777.77'
          : tipo === 'compra'
            ? '833.90'
            : '600.00';
        const campos = {
          icmsOutros: caso.icms,
          observacoes: caso.notas,
          icmsNoCalculo: !caso.historico,
          valorTotal: total,
        };
        const transacoes = financeiros[caso.fin];
        const operacao =
          tipo === 'compra'
            ? { ...compra, ...campos, transacoes }
            : { ...venda, ...campos, transacoes };
        const antes = JSON.stringify(operacao);
        const def =
          tipo === 'compra'
            ? buildCompraRomaneioTemplate({
                empresa,
                compra: { ...compra, ...campos, transacoes },
              })
            : buildVendaRomaneioTemplate({
                empresa,
                venda: { ...venda, ...campos, transacoes },
              });
        const texto = textos(def.content)
          .join(' | ')
          .replace(/\u00a0/g, ' ');
        // ICMS existe no sistema, mas nunca aparece no comprovante.
        expect(texto).not.toMatch(/ICMS/i);
        expect(texto).toContain(
          tipo === 'compra'
            ? 'Comprovante de Carga — Particular de Compra'
            : 'Comprovante de Carga — Particular de Venda',
        );
        expect(texto).not.toMatch(/Romaneio de (compra|venda)/i);
        expect(texto.includes('OBSERVAÇÕES')).toBe(caso.temNotas);
        if (caso.temNotas) expect(texto).toContain(caso.notas?.trim());
        expect(texto).toContain(`R$ ${total.replace('.', ',')}`);
        for (const rotulo of [
          'Peso bruto',
          'Peso líquido',
          'Peso descontado',
          'Frutas',
          'Média por fruta',
          'Preço por kg',
          'RESPONSÁVEL',
          'Responsável Sintético',
          'Assinatura / Carimbo',
          'ABC1D23',
          'Revisão 3',
        ])
          expect(texto).toContain(rotulo);
        for (const proibido of PROIBIDOS) expect(texto).not.toContain(proibido);
        expect(JSON.stringify(operacao)).toBe(antes);
        const buffer = await pdf(def);
        expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
        const output = process.env.HMN_ROMANEIOS_EVIDENCE_DIR;
        if (output) {
          fs.mkdirSync(output, { recursive: true });
          fs.writeFileSync(path.join(output, `${tipo}-${caso.id}.pdf`), buffer);
          fs.writeFileSync(
            path.join(output, `${tipo}-${caso.id}.expected.json`),
            JSON.stringify(
              {
                tipo,
                ...caso,
                total,
                notas: caso.notas?.trim() ?? '',
                operacaoPreservada: JSON.stringify(operacao) === antes,
              },
              null,
              2,
            ),
          );
        }
      },
    );
  });
}

describe('frete condicional e ICMS oculto nos comprovantes de venda', () => {
  const imprimirVenda = (campos: Partial<VendaRomaneioData['venda']>) =>
    textos(
      buildVendaRomaneioTemplate({
        empresa,
        venda: { ...venda, ...campos },
      }).content,
    )
      .join(' | ')
      .replace(/\u00a0/g, ' ');

  it('exibe o frete somente quando há valor informado e diferente de zero', () => {
    const comFrete = imprimirVenda({
      freteTotal: '75.00',
      icmsOutros: '25.50',
    });
    expect(comFrete).toContain('Valor do frete');
    expect(comFrete).not.toContain('Frete descontado');
    expect(comFrete).toContain('Modalidade frete');
    expect(comFrete).toContain('Adiantamento');
    expect(comFrete).not.toMatch(/ICMS/i);

    for (const zerado of [
      { freteTotal: '0.00', precoFrete: '0', tipoFrete: 'CIF' },
      { freteTotal: null, precoFrete: null, tipoFrete: 'FOB' },
      { freteTotal: 0, precoFrete: 0, tipoFrete: 'CIF', icmsOutros: '25.50' },
    ] as Partial<VendaRomaneioData['venda']>[]) {
      const texto = imprimirVenda(zerado);
      expect(texto).not.toMatch(/frete/i);
      expect(texto).not.toMatch(/ICMS/i);
      expect(texto).toContain('VALOR TOTAL DA VENDA');
    }
  });

  it('exibe o preço do frete quando só ele foi informado', () => {
    const texto = imprimirVenda({ freteTotal: null, precoFrete: '1.50' });
    expect(texto).toContain('Preço do frete');
    expect(texto).not.toContain('Frete descontado');
  });

  it('mostra o adiantamento só quando preenchido e deduzido do total persistido', () => {
    const base = { valorMelancia: '25590', freteTotal: '8000', icmsOutros: '1000.00', icmsNoCalculo: true, valorTotal: '16590' };
    const com = imprimirVenda(base);
    expect(com).toContain('Adiantamento');
    expect(com).not.toContain('Adiantamento informado');
    expect(com).toContain('R$ 1.000,00');
    for (const ausente of [{ icmsOutros: null }, { icmsOutros: '0' }] as Partial<VendaRomaneioData['venda']>[]) {
      expect(imprimirVenda({ ...base, ...ausente })).not.toContain('Adiantamento');
    }
    // MANTER o valor negociado: adiantamento informado mas não deduzido => condição explícita.
    const mantido = imprimirVenda({ ...base, valorTotal: '17590' });
    expect(mantido).toContain('Adiantamento informado');
    expect(mantido).toContain('não deduzido do total negociado');
  });

  it('exibe a modalidade e a composição de cada fórmula (exemplos do contratante)', () => {
    const colocada = imprimirVenda({ modalidadeVenda: 'VENDA_COLOCADA', pesoLiquido: 20000, precoMelancia: '1.50', valorMelancia: '30000', freteTotal: '6000', icmsOutros: '1000', icmsNoCalculo: true, valorTotal: '23000' });
    for (const t of ['Venda colocada', 'Valor bruto colocado', 'R$ 30.000,00', 'R$ 23.000,00']) expect(colocada).toContain(t);
    for (const t of ['descontado do total', 'acrescido ao total', 'Data da compra', 'Carga de origem']) expect(colocada).not.toContain(t);
    const mais = imprimirVenda({ modalidadeVenda: 'VENDA_MAIS_FRETE', pesoLiquido: 20000, precoMelancia: '1.20', valorMelancia: '24000', freteTotal: '6000', icmsOutros: '1000', icmsNoCalculo: true, valorTotal: '29000' });
    for (const t of ['Venda + frete', 'Mercadoria', 'R$ 24.000,00', 'Valor do frete', 'R$ 6.000,00', 'Adiantamento', 'R$ 29.000,00']) expect(mais).toContain(t);
    for (const t of ['descontado do total', 'acrescido ao total', 'Data da compra', 'Carga de origem']) expect(mais).not.toContain(t);
    expect(mais).not.toContain('Adiantamento informado');
    expect(mais).not.toContain('Frete descontado');
  });

  it('omite CPF/CNPJ ausente ou composto por zeros e mantém o informado', () => {
    for (const vazio of ['', '   ', '00000000000', '00000000000000', '000.000.000-00', '00.000.000/0000-00']) {
      const texto = imprimirVenda({ clienteDocumentoSnapshot: vazio, cliente: { nome: 'Cliente Sintético', cpf: null, cnpj: null } });
      expect(texto).not.toContain('CPF/CNPJ');
    }
    const informado = imprimirVenda({ clienteDocumentoSnapshot: '000.000.000-00', cliente: { nome: 'Cliente Sintético', cpf: '123.456.789-09' } });
    expect(informado).toContain('123.456.789-09');
  });

  it('não repete o pedido quando é igual ao romaneio, mas preserva se forem diferentes', () => {
    const igual = imprimirVenda({ numeroRomaneio: '000045', numeroPedido: '45' });
    expect(igual).not.toMatch(/\| Pedido \|/);
    const diferente = imprimirVenda({ numeroRomaneio: '000045', numeroPedido: '98765' });
    expect(diferente).toContain('Pedido');
    expect(diferente).toContain('98765');
  });

  it('conferência dos casos 008982 e 008981 usa o total persistido', () => {
    const a = imprimirVenda({ pesoLiquido: 17060, precoMelancia: '1.50', valorMelancia: '25590', freteTotal: '8000', icmsOutros: '1000', icmsNoCalculo: true, valorTotal: '16590' });
    for (const t of ['R$ 25.590,00', 'R$ 8.000,00', 'R$ 1.000,00', 'R$ 16.590,00']) expect(a).toContain(t);
    const b = imprimirVenda({ pesoLiquido: 17690, precoMelancia: '1.50', valorMelancia: '26535', freteTotal: '4000', icmsOutros: null, valorTotal: '22535' });
    for (const t of ['R$ 26.535,00', 'R$ 4.000,00', 'R$ 22.535,00']) expect(b).toContain(t);
    expect(b).not.toContain('Adiantamento');
  });
});

describe('comprovante de compra sem identificador interno', () => {
  it('omite Identificador e Controle interno mesmo preenchidos', () => {
    const texto = textos(buildCompraRomaneioTemplate({ empresa, compra: { ...compra, controleInterno: true } }).content).join(' | ');
    expect(texto).not.toContain('Identificador');
    expect(texto).not.toContain('Controle interno');
    expect(texto).toContain('VALOR TOTAL DA COMPRA');
  });
});
