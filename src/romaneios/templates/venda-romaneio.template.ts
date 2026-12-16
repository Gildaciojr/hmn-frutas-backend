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
  temValor,
  type TituloFinanceiro,
  veiculo,
} from './documento-base';

export interface VendaRomaneioData {
  empresa: {
    nome: string;

    telefone: string;

    endereco: string;

    email: string;

    responsaveis: string;
  };

  venda: {
    ////////////////////////////////////////////////////////
    // IDENTIFICAÇÃO
    ////////////////////////////////////////////////////////

    numeroRomaneio?: string | null;

    numeroPedido?: string | null;

    createdAt: Date;

    dataVenda?: Date | null;

    compraOrigemNumeroFolha?: string | null;

    compraOrigemId?: string | null;

    compraOrigem?: { dataCompra?: Date | null } | null;

    revisao?: number;

    ////////////////////////////////////////////////////////
    // CLIENTE
    ////////////////////////////////////////////////////////

    cliente: {
      nome: string;
      cpf?: string | null;
      cnpj?: string | null;
    };

    clienteDocumentoSnapshot?: string | null;

    telefone?: string | null;

    cidade?: string | null;

    localEntrega?: string | null;

    ////////////////////////////////////////////////////////
    // PRODUTO
    ////////////////////////////////////////////////////////

    produto?: string | null;

    qualidade?: string | null;

    ////////////////////////////////////////////////////////
    // LOGÍSTICA
    ////////////////////////////////////////////////////////

    destino?: string | null;

    placa?: string | null;

    modeloCaminhao?: string | null;

    tipoFrete?: string | null;

    precoFrete?: unknown;

    ////////////////////////////////////////////////////////
    // MOTORISTA
    ////////////////////////////////////////////////////////

    motoristaNome?: string | null;

    motoristaTelefone?: string | null;

    motoristaCpf?: string | null;

    ////////////////////////////////////////////////////////
    // PESAGEM
    ////////////////////////////////////////////////////////

    pesoBruto?: number | null;

    pesoDesconto?: number | null;

    pesoLiquido?: number | null;

    quantidadeFrutas?: number | null;

    mediaFruta?: number | null;

    ////////////////////////////////////////////////////////
    // ESTOQUE
    ////////////////////////////////////////////////////////

    quantidadeKg: number;

    ////////////////////////////////////////////////////////
    // FINANCEIRO
    ////////////////////////////////////////////////////////

    precoMelancia?: unknown;

    valorPorKg: unknown;

    valorMelancia?: unknown;

    freteTotal?: unknown;

    icmsOutros?: unknown;

    icmsNoCalculo?: boolean;

    valorTotal: unknown;

    ////////////////////////////////////////////////////////
    // OBSERVAÇÕES
    ////////////////////////////////////////////////////////

    observacoes?: string | null;

    usuarioResponsavelNome?: string | null;

    ////////////////////////////////////////////////////////
    // TÍTULOS DESTA VENDA
    ////////////////////////////////////////////////////////

    transacoes?: TituloFinanceiro[];
  };
}

/** Romaneio de uma única venda: não traz peso integral, custo ou margem da compra. */
export function buildVendaRomaneioTemplate(
  dados: VendaRomaneioData,
): TDocumentDefinitions {
  const { empresa, venda } = dados;
  const financeiro = situacaoFinanceira(venda.transacoes ?? [], 'recebimento');
  const referencia = venda.numeroRomaneio?.trim()
    ? `Romaneio ${venda.numeroRomaneio.trim()}`
    : venda.numeroPedido?.trim()
      ? `Pedido ${venda.numeroPedido.trim()}`
      : 'Venda sem número';
  const frete = Number(venda.freteTotal ?? 0);
  const icms = Number(venda.icmsOutros ?? 0);
  const temIcms = Number.isFinite(icms) && icms !== 0;
  const precoFrete = Number(venda.precoFrete ?? 0);
  const emissao = `Registrada em ${dataHora(new Date(venda.createdAt))}`;

  return documento(empresa, 'ROMANEIO DE VENDA', referencia, [
    cabecalho(empresa, 'ROMANEIO DE VENDA', emissao),
    identificacao(referencia, financeiro, venda.revisao ?? 0),
    campos(
      [
        ['Cliente', venda.cliente.nome],
        ['Data da venda', data(venda.dataVenda ?? venda.createdAt)],
        [
          'CPF/CNPJ',
          venda.clienteDocumentoSnapshot ??
            venda.cliente.cpf ??
            venda.cliente.cnpj,
        ],
        ['Vencimento', data(financeiro.vencimento) ?? 'Não informado'],
        ['Pedido', venda.numeroPedido],
        ['Telefone', venda.telefone],
        [
          'Carga de origem',
          venda.compraOrigemNumeroFolha?.trim()
            ? `Folha ${venda.compraOrigemNumeroFolha.trim()}`
            : (venda.compraOrigemId?.slice(0, 8).toUpperCase() ?? null),
        ],
        ['Data da compra', data(venda.compraOrigem?.dataCompra)],
        ['Produto', venda.produto],
        ['Qualidade', venda.qualidade],
      ],
      ['Cliente'],
    ),
    secao('TRANSPORTE E ENTREGA', [
      ['Veículo', veiculo(venda.modeloCaminhao)],
      ['Placa', venda.placa],
      ['Motorista', venda.motoristaNome],
      ['Telefone', venda.motoristaTelefone],
      ['CPF motorista', venda.motoristaCpf],
      ['Destino', venda.destino],
      ['Cidade', venda.cidade],
      ['Local de entrega', venda.localEntrega],
    ]),
    destaque(
      'PESAGEM E VALORES',
      [
        ['Peso bruto', quantidade(venda.pesoBruto, 'kg')],
        ['Peso líquido', quantidade(venda.pesoLiquido, 'kg')],
        ['Peso descontado', quantidade(venda.pesoDesconto, 'kg')],
        ['Frutas', quantidade(venda.quantidadeFrutas)],
        ['Média por fruta', quantidade(venda.mediaFruta, 'kg')],
        ['Preço por kg', dinheiro(venda.precoMelancia ?? venda.valorPorKg)],
        [
          'Mercadoria',
          temValor(venda.valorMelancia) ? dinheiro(venda.valorMelancia) : null,
        ],
        ['Frete descontado', frete > 0 ? dinheiro(frete) : null],
        [
          venda.icmsNoCalculo ? 'ICMS descontado' : 'ICMS informado',
          temIcms ? dinheiro(icms) : null,
        ],
        ['Modalidade frete', venda.tipoFrete],
        ['Preço do frete', precoFrete > 0 ? dinheiro(precoFrete) : null],
      ],
      'VALOR TOTAL DA VENDA',
      dinheiro(venda.valorTotal),
    ),
    secao('FINANCEIRO', [
      ['Valor total', dinheiro(venda.valorTotal)],
      [
        'Valor recebido',
        financeiro.temTitulo ? dinheiro(financeiro.pago) : null,
      ],
      [
        'Saldo a receber',
        financeiro.temTitulo && !financeiro.saldoEmAcordo
          ? dinheiro(financeiro.saldo)
          : null,
      ],
      [
        'Saldo no acordo',
        financeiro.saldoEmAcordo ? 'Ver ajuste negociado' : null,
      ],
      ['Situação', financeiro.situacao],
    ]),
    acordoSecao(financeiro),
    observacoes(venda.observacoes),
    assinatura(venda.usuarioResponsavelNome),
    {
      text: `${empresa.nome} AGRADECE SUA PREFERÊNCIA`,
      fontSize: 9,
      bold: true,
      color: CORES.verde,
      alignment: 'center',
      margin: [0, 14, 0, 0],
    },
  ]);
}
