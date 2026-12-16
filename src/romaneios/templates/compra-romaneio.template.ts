import type { TDocumentDefinitions } from 'pdfmake/interfaces';

import {
  assinatura,
  cabecalho,
  campos,
  CORES,
  data,
  dataHora,
  destaque,
  dinheiro,
  documento,
  identificacao,
  observacoes,
  quantidade,
  secao,
  situacaoFinanceira,
  acordoSecao,
  veiculo,
} from './documento-base';

export interface CompraRomaneioEmpresa {
  nome: string;

  telefone: string;

  endereco: string;

  email: string;

  responsaveis?: string;
}

export interface CompraRomaneioPessoa {
  id?: string;

  nome: string;

  telefone?: string | null;

  documento?: string | null;

  endereco?: string | null;

  cidade?: string | null;

  estado?: string | null;
}

export interface CompraRomaneioFazenda {
  id?: string;

  nome: string;

  cidade?: string | null;

  estado?: string | null;

  observacoes?: string | null;
}

export interface CompraRomaneioTransacao {
  id: string;

  valor: unknown;

  valorPago?: unknown;

  valorRestante?: unknown;

  statusFinanceiro?: string | null;

  formaPagamento?: string | null;

  vencimento?: Date | string | null;

  descricao?: string | null;
}

export interface CompraRomaneioCompra {
  ////////////////////////////////////////////////////////////
  // IDENTIFICAÇÃO
  ////////////////////////////////////////////////////////////

  id: string;

  numeroFolha?: string | null;

  createdAt: Date | string;

  dataCompra: Date | string;

  safra?: string | null;

  controleInterno?: boolean | null;

  ////////////////////////////////////////////////////////////
  // PESSOAS
  ////////////////////////////////////////////////////////////

  fornecedor?: CompraRomaneioPessoa | null;

  fazendaFornecedor?: CompraRomaneioFazenda | null;

  cliente?: CompraRomaneioPessoa | null;

  ////////////////////////////////////////////////////////////
  // PRODUTO
  ////////////////////////////////////////////////////////////

  produto?: string | null;

  categoria?: string | null;

  qualidadeFruta?: string | null;

  ////////////////////////////////////////////////////////////
  // TRANSPORTE
  ////////////////////////////////////////////////////////////

  modeloCaminhao?: string | null;

  placa?: string | null;

  cargueiro?: string | null;

  motoristaNome?: string | null;

  motoristaTelefone?: string | null;

  ////////////////////////////////////////////////////////////
  // PESAGEM
  ////////////////////////////////////////////////////////////

  kgBruto?: number | null;

  quantidadeFrutas?: number | null;

  mediaFruta?: number | null;

  tipoDesconto?: string | null;

  descontoPercentualAplicado?: number | null;

  descontoKgManual?: number | null;

  descontoKgCalculado?: number | null;

  kgDescontado?: number | null;

  kgLiquido?: number | null;

  ////////////////////////////////////////////////////////////
  // VALORES
  ////////////////////////////////////////////////////////////

  precoKg?: unknown;

  totalBruto?: unknown;

  despesas?: unknown;

  icmsOutros?: unknown;

  valorTotal?: unknown;

  ////////////////////////////////////////////////////////////
  // FINANCEIRO
  ////////////////////////////////////////////////////////////

  transacoes?: CompraRomaneioTransacao[];

  ////////////////////////////////////////////////////////////
  // AUDITORIA / OBSERVAÇÕES
  ////////////////////////////////////////////////////////////

  usuarioResponsavelNome?: string | null;

  observacoes?: string | null;

  revisao?: number;

  icmsNoCalculo?: boolean;
}

export interface CompraRomaneioData {
  empresa: CompraRomaneioEmpresa;

  compra: CompraRomaneioCompra;
}

function politicaDesconto(compra: CompraRomaneioCompra): string | null {
  if (compra.tipoDesconto === 'PERCENTUAL') {
    return `Percentual de ${quantidade(compra.descontoPercentualAplicado ?? 0)}%`;
  }
  if (compra.tipoDesconto === 'MANUAL_KG') return 'Manual, em kg';
  if (compra.tipoDesconto === 'AUTOMATICO_MODELO') {
    return 'Automático pelo veículo';
  }
  return null;
}

export function buildCompraRomaneioTemplate(
  dados: CompraRomaneioData,
): TDocumentDefinitions {
  const { empresa, compra } = dados;
  const financeiro = situacaoFinanceira(compra.transacoes ?? [], 'pagamento');
  const folha = compra.numeroFolha?.trim();
  const codigo = compra.id.slice(0, 8).toUpperCase();
  const referencia = folha ? `Folha ${folha}` : `Carga ${codigo}`;
  const icms = Number(compra.icmsOutros ?? 0);
  const temIcms = Number.isFinite(icms) && icms !== 0;
  const fornecedor = compra.fornecedor?.nome?.trim() || compra.cliente?.nome;

  return documento(empresa, 'ROMANEIO DE COMPRA', referencia, [
    cabecalho(
      empresa,
      'ROMANEIO DE COMPRA',
      `Registrada em ${dataHora(new Date(compra.createdAt))}`,
    ),
    identificacao(referencia, financeiro, compra.revisao ?? 0),
    campos(
      [
        ['Fornecedor', fornecedor],
        ['Data da compra', data(compra.dataCompra)],
        ['Fazenda', compra.fazendaFornecedor?.nome],
        ['Identificador', codigo],
        ['CPF/CNPJ', compra.fornecedor?.documento],
        ['Telefone', compra.fornecedor?.telefone],
        ['Endereço', compra.fornecedor?.endereco],
        ['Safra', compra.safra],
        ['Controle interno', compra.controleInterno ? 'Sim' : 'Não'],
      ],
      ['Fornecedor'],
    ),
    secao('TRANSPORTE', [
      ['Veículo', veiculo(compra.modeloCaminhao)],
      ['Placa', compra.placa],
      ['Motorista', compra.motoristaNome],
      ['Telefone', compra.motoristaTelefone],
      ['Cargueiro', compra.cargueiro],
    ]),
    destaque(
      'PESAGEM E VALORES',
      [
        ['Peso bruto', quantidade(compra.kgBruto, 'kg')],
        ['Peso líquido', quantidade(compra.kgLiquido, 'kg')],
        ['Peso descontado', quantidade(compra.descontoKgCalculado, 'kg')],
        ['Desconto', politicaDesconto(compra)],
        ['Frutas', quantidade(compra.quantidadeFrutas)],
        ['Média por fruta', quantidade(compra.mediaFruta, 'kg')],
        ['Preço por kg', dinheiro(compra.precoKg)],
        ['Total bruto', dinheiro(compra.totalBruto)],
        ['Despesas', dinheiro(compra.despesas)],
        [
          compra.icmsNoCalculo ? 'ICMS descontado' : 'ICMS informado',
          temIcms ? dinheiro(icms) : null,
        ],
        ['Qualidade', compra.qualidadeFruta],
      ],
      'VALOR TOTAL DA COMPRA',
      dinheiro(compra.valorTotal),
    ),
    temIcms && !compra.icmsNoCalculo
      ? {
          text: 'ICMS informado em registro anterior: não foi descontado do total.',
          fontSize: 8,
          color: CORES.rotulo,
          margin: [0, 3, 0, 0],
        }
      : null,
    secao('FINANCEIRO', [
      ['Valor total', dinheiro(compra.valorTotal)],
      ['Valor pago', financeiro.temTitulo ? dinheiro(financeiro.pago) : null],
      [
        'Saldo a pagar',
        financeiro.temTitulo && !financeiro.saldoEmAcordo
          ? dinheiro(financeiro.saldo)
          : null,
      ],
      [
        'Saldo no acordo',
        financeiro.saldoEmAcordo ? 'Ver ajuste negociado' : null,
      ],
      ['Situação', financeiro.situacao],
      ['Vencimento', data(financeiro.vencimento) ?? 'Não informado'],
    ]),
    acordoSecao(financeiro),
    observacoes(compra.observacoes),
    assinatura(compra.usuarioResponsavelNome),
  ]);
}
