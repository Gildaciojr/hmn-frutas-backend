import { composicaoFrete } from '../../vendas/venda-modalidade';
import { documentoInternoDaVenda, romaneioVisivel } from '../../common/utils/referencia-documental';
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
  rotuloQualidade,
  secao,
  temValor,
  type TituloFinanceiro,
  valorOpcional,
  veiculo,
} from './documento-base';

export type ResponsabilidadeFreteDocumento =
  | 'SEM_FRETE'
  | 'CLIENTE_PAGA_TRANSPORTADOR'
  | 'EMPRESA_PAGA'
  | 'EMPRESA_COBRA_DO_CLIENTE';

// O PDF da venda é do cliente: nunca mostra custo interno do transportador.
const ROTULO_FRETE: Record<ResponsabilidadeFreteDocumento, string> = {
  SEM_FRETE: 'Frete',
  CLIENTE_PAGA_TRANSPORTADOR: 'Frete (informativo)',
  EMPRESA_PAGA: 'Frete (empresa)',
  EMPRESA_COBRA_DO_CLIENTE: 'Frete cobrado',
};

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

    regraFrete?: number | null;
    responsabilidadeFrete?: ResponsabilidadeFreteDocumento | null;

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

    /** Interno: nunca é impresso. */

    descontoFinanceiro?: unknown;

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
  const romaneioExibido = romaneioVisivel(venda);
  const documentoInterno = documentoInternoDaVenda(venda);
  const referencia = romaneioExibido
    ? `Romaneio ${romaneioExibido}`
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
    (!romaneioExibido ||
      normalizarNumero(venda.numeroPedido) !==
        normalizarNumero(romaneioExibido)) &&
    (!documentoInterno ||
      normalizarNumero(venda.numeroPedido) !==
        normalizarNumero(documentoInterno));
  const responsabilidade = venda.responsabilidadeFrete ?? null;
  const composicao = composicaoFrete(venda);
  const maisFrete = venda.modalidadeVenda === 'VENDA_MAIS_FRETE';
  const freteNoTotal = composicao
    ? false
    : responsabilidade
    ? responsabilidade === 'EMPRESA_COBRA_DO_CLIENTE'
    : maisFrete;
  const subtraiFrete = composicao ? !maisFrete : !responsabilidade && !maisFrete;
  // Adiantamento (campo ICMS/outros): "Adiantamento" quando o total persistido o deduz de fato;
  // caso contrário é apenas informado (ex.: MANTER o valor negociado) e a condição é explícita.
  const adiantamento = valorOpcional(venda.icmsOutros);
  const totalComposto =
    (freteNoTotal ? Number(venda.valorMelancia) + frete : subtraiFrete ? Number(venda.valorMelancia) - frete : Number(venda.valorMelancia)) -
    (adiantamento ?? 0);
  const adiantamentoAplicado =
    adiantamento !== null &&
    venda.icmsNoCalculo !== false &&
    temValor(venda.valorMelancia) &&
    mesmoValor(totalComposto, Number(venda.valorTotal) + Number(venda.descontoFinanceiro ?? 0));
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
        ['Documento da venda', documentoInterno],
        ['Telefone', venda.telefone],
        ['Produto', venda.produto],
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
        ['Qualidade', rotuloQualidade(venda.qualidade)],
        ['Frutas', quantidade(venda.quantidadeFrutas)],
        ['Média por fruta', quantidade(venda.mediaFruta, 'kg')],
        ['Preço por kg', dinheiro(venda.precoMelancia ?? venda.valorPorKg)],
        [
          composicao ? (maisFrete ? 'Mercadoria' : 'Mercadoria com frete') : maisFrete || responsabilidade ? 'Mercadoria' : 'Valor bruto colocado',
          // Colocado: "Mercadoria com frete" é igual ao "Valor da venda"; a linha só aparece quando traz informação distinta.
          temValor(venda.valorMelancia) && !(composicao && !maisFrete) ? dinheiro(venda.valorMelancia) : null,
        ],
        [
          responsabilidade ? ROTULO_FRETE[responsabilidade] : composicao ? 'Frete' : 'Valor do frete',
          temFreteTotal ? dinheiro(frete) : null,
        ],
        ['Valor da venda', composicao ? dinheiro(composicao.valorVenda) : null],
        [
          adiantamentoAplicado ? 'Adiantamento' : 'Adiantamento informado',
          adiantamento === null
            ? null
            : adiantamentoAplicado
              ? dinheiro(adiantamento)
              : `${dinheiro(adiantamento)} (não deduzido do total negociado)`,
        ],
        [composicao ? 'Modalidade' : 'Modalidade de venda', composicao ? composicao.modalidade : responsabilidade ? null : maisFrete ? 'Venda + frete' : venda.modalidadeVenda ? 'Venda colocada' : null],
        ['Modalidade frete', temFrete && !responsabilidade && !composicao ? venda.tipoFrete : null],
        ['Preço do frete', temPrecoFrete ? dinheiro(precoFrete) : null],
      ],
      composicao ? 'VALOR A RECEBER' : 'VALOR TOTAL DA VENDA',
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
