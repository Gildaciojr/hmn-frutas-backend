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
  documentoInformado,
  documento,
  identificacao,
  mesmoValor,
  observacoes,
  quantidade,
  secao,
  temValor,
  type TituloFinanceiro,
  valorOpcional,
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

    modalidadeVenda?: 'VENDA_COLOCADA' | 'VENDA_MAIS_FRETE' | null;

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

const TITULO = 'Comprovante de Carga — Particular de Venda';

/** Romaneio de uma única venda: não traz peso integral, custo ou margem da compra. */
export function buildVendaRomaneioTemplate(
  dados: VendaRomaneioData,
): TDocumentDefinitions {
  const { empresa, venda } = dados;
  const referencia = venda.numeroRomaneio?.trim()
    ? `Romaneio ${venda.numeroRomaneio.trim()}`
    : venda.numeroPedido?.trim()
      ? `Pedido ${venda.numeroPedido.trim()}`
      : 'Venda sem número';
  const frete = Number(venda.freteTotal ?? 0);
  const precoFrete = Number(venda.precoFrete ?? 0);
  // Frete só aparece com valor informado e diferente de zero (nunca derivado de ICMS).
  const temFreteTotal = Number.isFinite(frete) && frete !== 0;
  const temPrecoFrete = Number.isFinite(precoFrete) && precoFrete !== 0;
  const temFrete = temFreteTotal || temPrecoFrete;
  const normalizarNumero = (valor?: string | null): string =>
    (valor ?? '').trim().replace(/^0+/, '');
  const pedidoDistinto =
    Boolean(venda.numeroPedido?.trim()) &&
    (!venda.numeroRomaneio?.trim() ||
      normalizarNumero(venda.numeroPedido) !==
        normalizarNumero(venda.numeroRomaneio));
  const maisFrete = venda.modalidadeVenda === 'VENDA_MAIS_FRETE';
  // Adiantamento (campo ICMS/outros): "Adiantamento" quando o total persistido o deduz de fato;
  // caso contrário é apenas informado (ex.: MANTER o valor negociado) e a condição é explícita.
  const adiantamento = valorOpcional(venda.icmsOutros);
  const totalComposto =
    (maisFrete ? Number(venda.valorMelancia) + frete : Number(venda.valorMelancia) - frete) -
    (adiantamento ?? 0);
  const adiantamentoAplicado =
    adiantamento !== null &&
    venda.icmsNoCalculo !== false &&
    temValor(venda.valorMelancia) &&
    mesmoValor(totalComposto, venda.valorTotal);
  const emissao = `Registrada em ${dataHora(new Date(venda.createdAt))}`;

  return documento(empresa, TITULO, referencia, [
    cabecalho(empresa, TITULO, emissao),
    identificacao(referencia, venda.revisao ?? 0),
    campos(
      [
        ['Cliente', venda.cliente.nome],
        ['Data da venda', data(venda.dataVenda ?? venda.createdAt)],
        [
          'CPF/CNPJ',
          documentoInformado(venda.clienteDocumentoSnapshot) ??
            documentoInformado(venda.cliente.cpf) ??
            documentoInformado(venda.cliente.cnpj),
        ],
        // O número principal já é o romaneio: o pedido só aparece se for outro identificador.
        ['Pedido', pedidoDistinto ? venda.numeroPedido : null],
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
      ['CPF motorista', documentoInformado(venda.motoristaCpf)],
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
          maisFrete ? 'Mercadoria' : 'Valor bruto colocado',
          temValor(venda.valorMelancia) ? dinheiro(venda.valorMelancia) : null,
        ],
        [
          'Valor do frete',
          temFreteTotal
            ? `${dinheiro(frete)} (${maisFrete ? 'acrescido ao total' : 'descontado do total'})`
            : null,
        ],
        [
          adiantamentoAplicado ? 'Adiantamento' : 'Adiantamento informado',
          adiantamento === null
            ? null
            : adiantamentoAplicado
              ? dinheiro(adiantamento)
              : `${dinheiro(adiantamento)} (não deduzido do total negociado)`,
        ],
        ['Modalidade de venda', maisFrete ? 'Venda + frete' : venda.modalidadeVenda ? 'Venda colocada' : null],
        ['Modalidade frete', temFrete ? venda.tipoFrete : null],
        ['Preço do frete', temPrecoFrete ? dinheiro(precoFrete) : null],
      ],
      'VALOR TOTAL DA VENDA',
      dinheiro(venda.valorTotal),
    ),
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
