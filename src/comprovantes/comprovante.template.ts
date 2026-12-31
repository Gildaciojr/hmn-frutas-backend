import type { Prisma } from '@prisma/client';
import type {
  Content,
  TableCell,
  TDocumentDefinitions,
} from 'pdfmake/interfaces';
import {
  cabecalho,
  campos,
  CORES,
  dataHora,
  dinheiro,
  documento,
  observacoes as secaoObservacoes,
  tituloSecao,
  type DocumentoEmpresa,
} from '../romaneios/templates/documento-base';
import {
  EMPRESA,
  type Natureza,
  type Quitacao,
  type Situacao,
} from './comprovante';
import { valorPorExtenso } from './valor-por-extenso';

export interface LancamentoComprovante {
  numero: string;
  referencia: string;
  valor: Prisma.Decimal;
  quitacao: Quitacao;
  situacao: Situacao;
  estornadoEm: Date | null;
}

export interface DadosComprovante {
  tipo: Natureza | 'ESTORNO';
  numero: string;
  natureza: Natureza;
  situacao: Situacao;
  contraparte: string;
  valor: Prisma.Decimal;
  efetuadoEm: Date;
  formaPagamento: string;
  lancamentos: LancamentoComprovante[];
  /** Operações cobertas por um acordo, sem rateio do valor. */
  operacoesDoAcordo: string[];
  observacoes: string | null;
  operacaoComercialCancelada: boolean;
  /** Preenchido no estorno: o lançamento que deixou de valer. */
  original?: { numero: string; efetuadoEm: Date };
  estorno?: { numero: string; efetuadoEm: Date } | null;
}

const DADOS_EMPRESA: DocumentoEmpresa = {
  nome: EMPRESA,
  telefone:
    'Hugo: (11) 96900-5002 | Miron: (62) 99909-8205 | Netinho: (62) 99962-5436',
  endereco: 'Rua Henrique Tito, 459 - St. Centro - CEP 76335-000 - Uruana/GO',
  email: 'hmnfrutas@gmail.com',
};

const FORMAS: Record<string, string> = {
  PIX: 'PIX',
  DINHEIRO: 'Dinheiro',
  CHEQUE: 'Cheque',
  TRANSFERENCIA: 'Transferência',
  BOLETO: 'Boleto',
};

export const ASSINATURA_INSTITUCIONAL =
  'HMN FRUTAS — Transparência e confiança em cada negociação.';

export const TITULOS: Record<DadosComprovante['tipo'], string> = {
  PAGAMENTO: 'COMPROVANTE DE PAGAMENTO',
  RECEBIMENTO: 'COMPROVANTE DE RECEBIMENTO',
  ESTORNO: 'COMPROVANTE DE ESTORNO',
};

export function rotuloQuitacao(natureza: Natureza, quitacao: Quitacao): string {
  const nome = natureza === 'PAGAMENTO' ? 'Pagamento' : 'Recebimento';
  if (quitacao === 'PARCIAL') return `${nome} parcial`;
  return quitacao === 'INTEGRAL' ? `${nome} integral` : 'Quitação do saldo';
}

const semBordas = {
  hLineWidth: () => 0,
  vLineWidth: () => 0,
  paddingLeft: () => 0,
  paddingRight: () => 0,
  paddingTop: () => 0,
  paddingBottom: () => 0,
};

function selo(texto: string, cor: string): Content {
  return {
    table: {
      body: [
        [
          {
            text: texto,
            fontSize: 8.5,
            bold: true,
            color: CORES.branco,
            fillColor: cor,
            characterSpacing: 0.5,
            margin: [9, 4, 9, 2],
          },
        ],
      ],
    },
    layout: semBordas,
  };
}

function identificacao(dados: DadosComprovante): Content {
  const estorno = dados.tipo === 'ESTORNO';
  const texto = estorno
    ? 'ESTORNO REGISTRADO'
    : dados.situacao === 'VALIDO'
      ? 'REGISTRO CONFIRMADO'
      : dados.situacao;
  const cor =
    !estorno && dados.situacao === 'VALIDO' ? CORES.verde : CORES.polpa;
  return {
    margin: [0, 12, 0, 12],
    columns: [
      {
        width: '*',
        stack: [
          { text: 'Número do comprovante', fontSize: 8.5, color: CORES.rotulo },
          { text: dados.numero, fontSize: 14, bold: true },
        ],
      },
      { width: 'auto', stack: [selo(texto, cor)], margin: [0, 6, 0, 0] },
    ],
  };
}

function valorEmDestaque(dados: DadosComprovante): Content {
  const valido = dados.tipo !== 'ESTORNO' && dados.situacao === 'VALIDO';
  const rotulo =
    dados.tipo === 'ESTORNO'
      ? 'VALOR ESTORNADO'
      : dados.natureza === 'PAGAMENTO'
        ? 'VALOR PAGO'
        : 'VALOR RECEBIDO';
  return {
    table: {
      widths: ['*'],
      body: [
        [
          {
            fillColor: valido ? CORES.verde : CORES.polpa,
            margin: [18, 15, 18, 12],
            stack: [
              {
                text:
                  valido || dados.tipo === 'ESTORNO'
                    ? rotulo
                    : `${rotulo} · ${dados.situacao}`,
                fontSize: 9.5,
                bold: true,
                color: CORES.branco,
                characterSpacing: 1,
              },
              {
                text: dinheiro(dados.valor),
                fontSize: 30,
                bold: true,
                color: CORES.branco,
                margin: [0, 3, 0, 1],
                ...(valido || dados.tipo === 'ESTORNO'
                  ? {}
                  : { decoration: 'lineThrough' as const }),
              },
              {
                text: valorPorExtenso(dados.valor),
                fontSize: 9.5,
                color: CORES.branco,
              },
            ],
          },
        ],
      ],
    },
    layout: semBordas,
  };
}

function parte(rotulo: string, nome: string): TableCell {
  return {
    fillColor: CORES.verdeSuave,
    margin: [12, 10, 12, 8],
    stack: [
      {
        text: rotulo,
        fontSize: 8.5,
        bold: true,
        color: CORES.verde,
        characterSpacing: 0.8,
      },
      { text: nome, fontSize: 13, bold: true, margin: [0, 3, 0, 0] },
    ],
  };
}

function partes(dados: DadosComprovante): Content {
  const pagamento = dados.natureza === 'PAGAMENTO';
  return {
    margin: [0, 10, 0, 4],
    table: {
      widths: ['*', 8, '*'],
      body: [
        [
          parte('PAGADOR', pagamento ? EMPRESA : dados.contraparte),
          '',
          parte('RECEBEDOR', pagamento ? dados.contraparte : EMPRESA),
        ],
      ],
    },
    layout: semBordas,
  };
}

/** Aviso que nunca pode passar despercebido: documento sem validade ou com lançamento excluído do total. */
function aviso(texto: string): Content {
  return {
    margin: [0, 0, 0, 12],
    table: {
      widths: ['*'],
      body: [
        [
          {
            text: texto,
            fontSize: 9.5,
            bold: true,
            color: CORES.polpa,
            fillColor: '#FEF2F2',
            margin: [10, 7, 10, 5],
          },
        ],
      ],
    },
    layout: semBordas,
  };
}

/** Situação do original: quando ocorreu o estorno e, no lançamento individual, o documento dele. */
function textoEstornado(dados: DadosComprovante): string {
  const nome = dados.natureza === 'PAGAMENTO' ? 'Pagamento' : 'Recebimento';
  // Na operação de várias cargas vale o último estorno, que encerrou o conjunto.
  const em =
    dados.estorno?.efetuadoEm ??
    dados.lancamentos
      .flatMap((item) => item.estornadoEm ?? [])
      .sort((a, b) => b.getTime() - a.getTime())[0];
  const referencia = dados.estorno
    ? ` Referência do estorno: ${dados.estorno.numero}.`
    : '';
  return `${nome} estornado${em ? ` em ${dataHora(em)}` : ''}.${referencia}`;
}

function avisos(dados: DadosComprovante): Content[] {
  const lista: Content[] = [];
  const nome = dados.natureza === 'PAGAMENTO' ? 'pagamento' : 'recebimento';
  if (dados.tipo === 'ESTORNO' && dados.original)
    lista.push(
      aviso(
        `Estorno financeiro registrado em ${dataHora(dados.efetuadoEm)}, referente ao comprovante ${dados.original.numero}.`,
      ),
    );
  else if (dados.situacao === 'ESTORNADO')
    lista.push(aviso(textoEstornado(dados)));
  else if (dados.situacao === 'CANCELADO')
    lista.push(
      aviso(
        `Documento histórico, sem validade como comprovante de ${nome}: o título financeiro desta operação foi cancelado.`,
      ),
    );
  else {
    const excluidos = dados.lancamentos.filter(
      (item) => item.situacao !== 'VALIDO',
    ).length;
    if (excluidos)
      lista.push(
        aviso(
          excluidos === 1
            ? 'Um lançamento desta operação foi estornado ou cancelado e não compõe o valor total.'
            : `${excluidos} lançamentos desta operação foram estornados ou cancelados e não compõem o valor total.`,
        ),
      );
  }
  return lista;
}

function composicao(dados: DadosComprovante): Content {
  const cab = (text: string, direita = false): TableCell => ({
    text,
    fontSize: 8.5,
    bold: true,
    color: CORES.rotulo,
    alignment: direita ? 'right' : 'left',
  });
  return {
    margin: [0, 14, 0, 0],
    stack: [
      tituloSecao(`COMPOSIÇÃO · ${dados.lancamentos.length} LANÇAMENTOS`),
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: ['*', 105, 118, 88],
          body: [
            [
              cab('Referência'),
              cab('Comprovante'),
              cab('Situação'),
              cab('Valor', true),
            ],
            ...dados.lancamentos.map((item): TableCell[] => {
              const valido = item.situacao === 'VALIDO';
              return [
                { text: item.referencia, bold: true },
                { text: item.numero, fontSize: 8.5, color: CORES.rotulo },
                {
                  text: valido
                    ? rotuloQuitacao(dados.natureza, item.quitacao)
                    : item.estornadoEm
                      ? `Estornado em ${dataHora(item.estornadoEm)}`
                      : 'Cancelado',
                  fontSize: 9,
                  color: valido ? CORES.texto : CORES.polpa,
                },
                {
                  text: dinheiro(item.valor),
                  alignment: 'right',
                  noWrap: true,
                  bold: valido,
                  ...(valido
                    ? {}
                    : {
                        decoration: 'lineThrough' as const,
                        color: CORES.rotulo,
                      }),
                },
              ];
            }),
            [
              {
                text:
                  dados.situacao === 'VALIDO'
                    ? 'Total'
                    : `Total ${dados.situacao.toLowerCase()}`,
                bold: true,
                color: CORES.verde,
                colSpan: 3,
              },
              '',
              '',
              {
                text: dinheiro(dados.valor),
                bold: true,
                color: CORES.verde,
                alignment: 'right',
                noWrap: true,
              },
            ],
          ],
        },
        layout: {
          hLineWidth: (i: number) => (i === 0 ? 0 : 0.6),
          vLineWidth: () => 0,
          hLineColor: () => CORES.linha,
          paddingLeft: () => 0,
          paddingRight: () => 8,
          paddingTop: () => 5,
          paddingBottom: () => 4,
        },
      },
    ],
  };
}

function detalhes(dados: DadosComprovante): Content {
  const unico = dados.lancamentos.length === 1 ? dados.lancamentos[0] : null;
  const evento =
    dados.tipo === 'ESTORNO'
      ? 'Data do estorno'
      : dados.natureza === 'PAGAMENTO'
        ? 'Pago em'
        : 'Recebido em';
  return {
    margin: [0, 12, 0, 0],
    stack: [
      tituloSecao(
        dados.tipo === 'ESTORNO'
          ? 'DADOS DO ESTORNO'
          : `DADOS DO ${dados.natureza}`,
      ),
      campos([
        [evento, dataHora(dados.efetuadoEm)],
        ['Forma', FORMAS[dados.formaPagamento] ?? dados.formaPagamento],
        ['Referente a', unico?.referencia],
        [
          'Tipo',
          unico && dados.tipo !== 'ESTORNO'
            ? rotuloQuitacao(dados.natureza, unico.quitacao)
            : null,
        ],
        ['Original', dados.original?.numero],
        [
          'Data original',
          dados.original ? dataHora(dados.original.efetuadoEm) : null,
        ],
      ]) ?? '',
      dados.operacoesDoAcordo.length
        ? {
            text: [
              { text: 'Operações do acordo: ', color: CORES.rotulo },
              dados.operacoesDoAcordo.join('; '),
            ],
            fontSize: 9,
            margin: [0, 5, 0, 0],
          }
        : '',
      dados.operacaoComercialCancelada && dados.situacao === 'VALIDO'
        ? {
            text: `A operação comercial foi cancelada depois. O ${dados.natureza.toLowerCase()} permanece registrado e não foi estornado.`,
            fontSize: 9,
            color: CORES.ambar,
            margin: [0, 5, 0, 0],
          }
        : '',
    ],
  };
}

export function buildComprovanteTemplate(
  dados: DadosComprovante,
  emitidoEm = new Date(),
): TDocumentDefinitions {
  const titulo = TITULOS[dados.tipo];
  const base = documento(
    DADOS_EMPRESA,
    titulo,
    dados.numero,
    [
      cabecalho(DADOS_EMPRESA, titulo, `Emitido em ${dataHora(emitidoEm)}`),
      identificacao(dados),
      ...avisos(dados),
      valorEmDestaque(dados),
      partes(dados),
      detalhes(dados),
      dados.lancamentos.length > 1 ? composicao(dados) : null,
      secaoObservacoes(dados.observacoes),
      {
        margin: [0, 22, 0, 0],
        fontSize: 8.5,
        color: CORES.verde,
        alignment: 'center',
        text: ASSINATURA_INSTITUCIONAL,
      },
    ],
    emitidoEm,
  );
  const marca = dados.tipo === 'ESTORNO' ? null : dados.situacao;
  return marca && marca !== 'VALIDO'
    ? {
        ...base,
        watermark: {
          text: marca,
          color: CORES.polpa,
          opacity: 0.12,
          bold: true,
        },
      }
    : base;
}
