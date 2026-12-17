import type { TDocumentDefinitions } from 'pdfmake/interfaces';

import {
  assinatura,
  cabecalho,
  campos,
  data,
  dataHora,
  destaque,
  dinheiro,
  documentoInformado,
  mesmoValor,
  valorOpcional,
  documento,
  identificacao,
  observacoes,
  quantidade,
  secao,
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

const TITULO = 'Comprovante de Carga — Particular de Compra';

export function buildCompraRomaneioTemplate(
  dados: CompraRomaneioData,
): TDocumentDefinitions {
  const { empresa, compra } = dados;
  const folha = compra.numeroFolha?.trim();
  const codigo = compra.id.slice(0, 8).toUpperCase();
  const referencia = folha ? `Folha ${folha}` : `Carga ${codigo}`;
  // "Adiantamento" só quando o total persistido o deduz de fato; senão fica explícito que é apenas informado.
  const adiantamento = valorOpcional(compra.icmsOutros);
  const adiantamentoAplicado =
    adiantamento !== null &&
    compra.icmsNoCalculo !== false &&
    mesmoValor(
      Number(compra.totalBruto) - Number(compra.despesas ?? 0) - adiantamento,
      compra.valorTotal,
    );
  const fornecedor = compra.fornecedor?.nome?.trim() || compra.cliente?.nome;

  return documento(empresa, TITULO, referencia, [
    cabecalho(
      empresa,
      TITULO,
      `Registrada em ${dataHora(new Date(compra.createdAt))}`,
    ),
    identificacao(referencia, compra.revisao ?? 0),
    campos(
      [
        ['Fornecedor', fornecedor],
        ['Data da compra', data(compra.dataCompra)],
        ['Fazenda', compra.fazendaFornecedor?.nome],
        ['CPF/CNPJ', documentoInformado(compra.fornecedor?.documento)],
        ['Telefone', compra.fornecedor?.telefone],
        ['Endereço', compra.fornecedor?.endereco],
        ['Safra', compra.safra],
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
        [
          'Despesas',
          valorOpcional(compra.despesas) !== null ? dinheiro(compra.despesas) : null,
        ],
        [
          adiantamentoAplicado ? 'Adiantamento' : 'Adiantamento informado',
          adiantamento === null
            ? null
            : adiantamentoAplicado
              ? dinheiro(adiantamento)
              : `${dinheiro(adiantamento)} (não deduzido do total negociado)`,
        ],
        ['Qualidade', compra.qualidadeFruta],
      ],
      'VALOR TOTAL DA COMPRA',
      dinheiro(compra.valorTotal),
    ),
    observacoes(compra.observacoes),
    assinatura(compra.usuarioResponsavelNome),
  ]);
}
