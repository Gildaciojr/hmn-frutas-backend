/** Identidade documental HMN Frutas: peças comuns aos romaneios. */
import fs from 'node:fs';
import path from 'node:path';

import type {
  Content,
  ContentStack,
  TableCell,
  TDocumentDefinitions,
} from 'pdfmake/interfaces';

import {
  formatOperationalDate,
  getBusinessTodayYmd,
} from '../../common/utils/report-period';

export const CORES = {
  verde: '#166534',
  verdeSuave: '#F1F8F3',
  verdeBorda: '#CFE3D2',
  polpa: '#B91C1C',
  ambar: '#B45309',
  texto: '#111827',
  rotulo: '#5B6472',
  linha: '#E5E7EB',
  branco: '#FFFFFF',
};

export interface DocumentoEmpresa {
  nome: string;
  telefone: string;
  endereco: string;
  email: string;
  responsaveis?: string;
}

/** Valor nulo ou vazio omite o campo: o documento não inventa informação. */
export type Campo = [rotulo: string, valor: string | null | undefined];

export interface TituloFinanceiro {
  valor: unknown;
  valorPago?: unknown;
  valorRestante?: unknown;
  statusFinanceiro?: string | null;
  vencimento?: Date | string | null;
  substituidaPorAcordoId?: string | null;
  substituidaPorAcordo?: AcordoDocumento | null;
  acordosHistoricos?: { acordo: AcordoDocumento }[];
}

/** Acordo consolidado que passou a responder pelo saldo de um título. */
export interface AcordoDocumento {
  estado?: string;
  id: string;
  createdAt: Date | string;
  saldoOriginal: unknown;
  desconto: unknown;
  acrescimo: unknown;
  valorAcordado: unknown;
  titulo?: { valorPago?: unknown; valorRestante?: unknown } | null;
  _count: { titulos: number };
}

export interface SituacaoFinanceira {
  temTitulo: boolean;
  cancelado: boolean;
  total: number;
  pago: number;
  saldo: number;
  vencimento: Date | string | null;
  situacao: string;
  cor: string;
  /** Saldo deste documento que está dentro de um acordo com outras operações. */
  saldoEmAcordo: number;
  acordos: AcordoDocumento[];
}

const numero = (valor: unknown): number => {
  const convertido = Number(valor ?? 0);
  return Number.isFinite(convertido) ? convertido : 0;
};

export const temValor = (valor: unknown): boolean =>
  valor !== null && valor !== undefined && valor !== '';

/** CPF/CNPJ opcional: ausente, vazio ou composto só por zeros (placeholder) não é impresso. */
export const documentoInformado = (valor?: string | null): string | null => {
  const texto = valor?.trim();
  if (!texto) return null;
  const digitos = texto.replace(/\D/g, '');
  if (!digitos || /^0+$/.test(digitos)) return null;
  return texto;
};

/** Valor monetário opcional: só existe quando informado e diferente de zero. */
export const valorOpcional = (valor: unknown): number | null => {
  if (!temValor(valor)) return null;
  const n = Number(valor);
  return Number.isFinite(n) && n !== 0 ? n : null;
};

/** Compara valores monetários em centavos (evita erro de ponto flutuante). */
export const mesmoValor = (a: unknown, b: unknown): boolean =>
  Math.round(Number(a) * 100) === Math.round(Number(b) * 100);

export const dinheiro = (valor: unknown): string =>
  numero(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const quantidade = (valor: unknown, unidade?: string): string | null => {
  if (!temValor(valor)) return null;
  const texto = numero(valor).toLocaleString('pt-BR', {
    maximumFractionDigits: 3,
  });
  return unidade ? `${texto} ${unidade}` : texto;
};

export const data = (valor?: Date | string | null): string | null =>
  valor ? formatOperationalDate(valor) : null;

export const dataHora = (valor: Date): string =>
  new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(valor);

export const veiculo = (modelo?: string | null): string | null =>
  modelo
    ? ({ TRUCK: 'Truck', BITRUCK: 'Bitruck', CARRETA: 'Carreta' }[modelo] ??
      modelo)
    : null;

/** Situação lida dos títulos gravados; nada é recalculado ou alterado. */
export function situacaoFinanceira(
  titulos: TituloFinanceiro[],
  verbo: 'pagamento' | 'recebimento',
  hoje = getBusinessTodayYmd(),
): SituacaoFinanceira {
  const ativos = titulos.filter((t) => t.statusFinanceiro !== 'CANCELADO');
  const centavos = (valor: unknown) => Math.round(numero(valor) * 100);
  let total = 0;
  let pago = 0;
  let saldo = 0;
  let saldoEmAcordo = 0;
  const acordos = new Map<string, AcordoDocumento>();
  for (const titulo of ativos) {
    total += centavos(titulo.valor);
    pago += centavos(titulo.valorPago);
    const restante = temValor(titulo.valorRestante)
      ? centavos(titulo.valorRestante)
      : centavos(titulo.valor) - centavos(titulo.valorPago);
    for (const h of titulo.acordosHistoricos ?? []) acordos.set(h.acordo.id, h.acordo);
    const acordo = titulo.substituidaPorAcordo?.estado !== "REVERTIDO" ? titulo.substituidaPorAcordo : null;
    if (!acordo) saldo += restante;
    else {
      acordos.set(acordo.id, acordo);
      // Acordo de uma só operação: o saldo efetivo é o do próprio documento.
      // Com várias operações não há rateio; o saldo é informado pelo acordo.
      if (acordo._count.titulos === 1) {
        saldo += centavos(acordo.titulo?.valorRestante);
        pago += centavos(acordo.titulo?.valorPago);
      } else saldoEmAcordo += restante;
    }
  }
  const vencimento =
    ativos.find((t) => t.vencimento)?.vencimento ?? (null as Date | null);
  const vencido =
    saldo > 0 &&
    vencimento !== null &&
    new Date(vencimento).toISOString().slice(0, 10) < hoje;
  const nome = verbo === 'pagamento' ? 'Pagamento' : 'Recebimento';
  let situacao = `${nome} pendente`;
  let cor = CORES.ambar;
  const cancelado = titulos.length > 0 && ativos.length === 0;
  if (!titulos.length) {
    situacao = 'Sem título financeiro';
    cor = CORES.rotulo;
  } else if (cancelado) {
    situacao = 'Título cancelado';
    cor = CORES.polpa;
  } else if (saldoEmAcordo > 0) {
    const lista = [...acordos.values()].filter(a => a.estado !== "REVERTIDO");
    situacao = lista.every((a) => centavos(a.valorAcordado) === 0)
      ? 'Extinto por ajuste comercial'
      : lista.every((a) => centavos(a.titulo?.valorRestante) === 0)
        ? 'Quitado por acordo'
        : lista.some(a => centavos(a.titulo?.valorPago) > 0) ? 'Acordo parcialmente pago' : 'Acordo em aberto';
  } else if (
    saldo <= 0 &&
    [...acordos.values()].some((a) => a.estado !== "REVERTIDO" && centavos(a.valorAcordado) === 0)
  ) {
    situacao = 'Extinto por ajuste comercial';
    cor = CORES.verde;
  } else if (saldo <= 0) {
    situacao = verbo === 'pagamento' ? 'Pago' : 'Recebido';
    cor = CORES.verde;
  } else if (vencido) {
    situacao = `${nome} vencido`;
    cor = CORES.polpa;
  } else if (pago > 0) {
    situacao = `${nome} parcial`;
  }
  return {
    temTitulo: ativos.length > 0,
    cancelado,
    total: total / 100,
    pago: pago / 100,
    saldo: saldo / 100,
    vencimento,
    situacao,
    cor,
    saldoEmAcordo: saldoEmAcordo / 100,
    acordos: [...acordos.values()],
  };
}

/** Quadro do ajuste negociado. Valores são os do acordo, sem rateio. */
export function acordoSecao(financeiro: SituacaoFinanceira): Content | null {
  if (!financeiro.acordos.length) return null;
  return {
    stack: financeiro.acordos.map((acordo) => {
      const operacoes = acordo._count.titulos;
      const desconto = numero(acordo.desconto);
      const acrescimo = numero(acordo.acrescimo);
      return {
        unbreakable: true,
        margin: [0, 10, 0, 0],
        stack: [
          tituloSecao('AJUSTE NEGOCIADO'),
          campos(
            [
              ['Acordo', acordo.id.slice(0, 8).toUpperCase()],
              [
                'Negociado em',
                data(getBusinessTodayYmd(new Date(acordo.createdAt))),
              ],
              ['Operações no acordo', String(operacoes)],
              ['Situação do acordo', acordo.estado === 'REVERTIDO' ? 'Revertido; saldos originais preservados' : numero(acordo.valorAcordado) === 0 ? 'Extinto por desconto integral' : numero(acordo.titulo?.valorRestante) === 0 ? 'Liquidado mediante acordo' : numero(acordo.titulo?.valorPago) > 0 ? 'Parcialmente pago' : 'Em aberto'],
              ['Saldo antes', operacoes === 1 && acordo.estado !== 'REVERTIDO' ? dinheiro(acordo.saldoOriginal) : null],
              ['Desconto', operacoes === 1 && acordo.estado !== 'REVERTIDO' && desconto > 0 ? dinheiro(desconto) : null],
              ['Acréscimo', operacoes === 1 && acordo.estado !== 'REVERTIDO' && acrescimo > 0 ? dinheiro(acrescimo) : null],
              ['Saldo negociado', operacoes === 1 && acordo.estado !== 'REVERTIDO' ? dinheiro(acordo.valorAcordado) : null],
              ['Pago no acordo', operacoes === 1 && acordo.estado !== 'REVERTIDO' ? dinheiro(acordo.titulo?.valorPago) : null],
              ['Saldo do acordo', operacoes === 1 && acordo.estado !== 'REVERTIDO' ? dinheiro(acordo.titulo?.valorRestante) : null],
            ],
            ['Saldo negociado'],
          ) ?? '',
          operacoes > 1
            ? {
                text: `Este documento participa de acordo com ${operacoes} operações. Ajustes e pagamentos consolidados não são atribuídos a esta operação. O ajuste não é rateado por romaneio. Consulte o acordo completo: ${acordo.id}.`,
                fontSize: 8,
                color: CORES.rotulo,
                margin: [0, 3, 0, 0],
              }
            : '',
        ],
      };
    }),
  };
}

function logo(): string | null {
  const caminho = path.resolve(
    process.cwd(),
    'uploads',
    'empresa',
    'logo-hmn.png',
  );
  return fs.existsSync(caminho)
    ? `data:image/png;base64,${fs.readFileSync(caminho).toString('base64')}`
    : null;
}

export function cabecalho(
  empresa: DocumentoEmpresa,
  titulo: string,
  subtitulo: string,
): Content {
  const imagem = logo();
  return {
    stack: [
      {
        columns: [
          imagem
            ? { image: imagem, width: 92 }
            : {
                text: empresa.nome,
                width: 92,
                bold: true,
                color: CORES.verde,
              },
          {
            width: '*',
            stack: [
              {
                text: empresa.nome,
                fontSize: 14,
                bold: true,
                color: CORES.verde,
              },
              { text: 'Produção, compra e venda de melancias', fontSize: 8.5 },
              {
                text: empresa.telefone,
                fontSize: 8,
                color: CORES.rotulo,
                margin: [0, 3, 0, 0],
              },
              { text: empresa.endereco, fontSize: 8, color: CORES.rotulo },
              { text: empresa.email, fontSize: 8, color: CORES.rotulo },
            ],
          },
        ],
        columnGap: 14,
      },
      {
        columns: [
          {
            text: titulo,
            fontSize: 14,
            bold: true,
            color: CORES.polpa,
            width: '*',
          },
          {
            text: subtitulo,
            width: 'auto',
            fontSize: 8,
            color: CORES.rotulo,
            alignment: 'right',
            margin: [0, 6, 0, 0],
          },
        ],
        margin: [0, 10, 0, 5],
      },
      linha(CORES.verde, 1.5),
    ],
  };
}

export function linha(cor = CORES.linha, espessura = 0.8): Content {
  return {
    canvas: [
      {
        type: 'line',
        x1: 0,
        y1: 0,
        x2: 523,
        y2: 0,
        lineWidth: espessura,
        lineColor: cor,
      },
    ],
  };
}

export function identificacao(codigo: string, revisao: number): Content {
  return {
    columns: [
      { text: codigo, fontSize: 18, bold: true, width: '*' },
      {
        width: 'auto',
        text: `Revisão ${revisao}`,
        fontSize: 8,
        color: CORES.rotulo,
        alignment: 'right',
      },
    ],
    margin: [0, 12, 0, 6],
  };
}

/** Campos em duas colunas (rótulo discreto, valor legível). */
export function campos(
  lista: Campo[],
  destaques: string[] = [],
): Content | null {
  const presentes = lista.filter(([, valor]) => temValor(valor?.trim()));
  if (!presentes.length) return null;
  const celula = ([rotulo, valor]: Campo): TableCell[] => [
    { text: rotulo, fontSize: 8.5, color: CORES.rotulo, margin: [0, 1, 0, 0] },
    {
      text: valor ?? '',
      fontSize: 9.5,
      bold: destaques.includes(rotulo),
      color: destaques.includes(rotulo) ? CORES.verde : CORES.texto,
    },
  ];
  const linhas: TableCell[][] = [];
  for (let i = 0; i < presentes.length; i += 2) {
    linhas.push([
      ...celula(presentes[i]),
      ...(presentes[i + 1] ? celula(presentes[i + 1]) : ['', '']),
    ]);
  }
  return {
    table: { widths: [86, '*', 86, '*'], body: linhas, dontBreakRows: true },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: () => 0,
      paddingLeft: () => 0,
      paddingRight: () => 8,
      paddingTop: () => 2.5,
      paddingBottom: () => 2.5,
    },
  };
}

export function secao(titulo: string, lista: Campo[]): Content | null {
  const corpo = campos(lista);
  if (!corpo) return null;
  return {
    unbreakable: true,
    margin: [0, 10, 0, 0],
    stack: [tituloSecao(titulo), corpo],
  };
}

export function tituloSecao(titulo: string): Content {
  return {
    text: titulo,
    fontSize: 9,
    bold: true,
    color: CORES.verde,
    characterSpacing: 0.8,
    margin: [0, 0, 0, 4],
  };
}

/** Bloco destacado com o valor principal em faixa própria. */
export function destaque(
  titulo: string,
  lista: Campo[],
  rotuloTotal: string,
  total: string,
): ContentStack {
  return {
    unbreakable: true,
    margin: [0, 12, 0, 0],
    stack: [
      {
        table: {
          widths: ['*'],
          body: [
            [
              {
                fillColor: CORES.verdeSuave,
                stack: [tituloSecao(titulo), campos(lista) ?? ''],
                margin: [6, 6, 2, 4],
              },
            ],
            [
              {
                fillColor: CORES.verde,
                columns: [
                  {
                    text: rotuloTotal,
                    color: CORES.branco,
                    bold: true,
                    fontSize: 10,
                    margin: [0, 4, 0, 0],
                  },
                  {
                    text: total,
                    color: CORES.branco,
                    bold: true,
                    fontSize: 16,
                    alignment: 'right',
                    noWrap: true,
                  },
                ],
                margin: [6, 6, 6, 5],
              },
            ],
          ],
        },
        layout: {
          hLineColor: () => CORES.verdeBorda,
          vLineColor: () => CORES.verdeBorda,
        },
      },
    ],
  };
}

export function observacoes(texto?: string | null): Content | null {
  if (!texto?.trim()) return null;
  return {
    margin: [0, 10, 0, 0],
    stack: [tituloSecao('OBSERVAÇÕES'), { text: texto.trim(), fontSize: 9 }],
  };
}

export function assinatura(responsavel?: string | null): Content {
  return {
    unbreakable: true,
    margin: [0, 26, 0, 0],
    columns: [
      {
        width: '*',
        stack: responsavel?.trim()
          ? [
              { text: 'RESPONSÁVEL', fontSize: 8, color: CORES.rotulo },
              { text: responsavel.trim(), fontSize: 9.5 },
            ]
          : [{ text: '' }],
      },
      {
        width: 210,
        stack: [
          {
            canvas: [
              {
                type: 'line',
                x1: 0,
                y1: 0,
                x2: 210,
                y2: 0,
                lineWidth: 0.7,
                lineColor: CORES.rotulo,
              },
            ],
          },
          {
            text: 'Assinatura / Carimbo',
            fontSize: 8,
            color: CORES.rotulo,
            alignment: 'center',
            margin: [0, 3, 0, 0],
          },
        ],
      },
    ],
  };
}

export function documento(
  empresa: DocumentoEmpresa,
  titulo: string,
  referencia: string,
  conteudo: (Content | null)[],
  emitidoEm = new Date(),
): TDocumentDefinitions {
  return {
    pageSize: 'A4',
    pageMargins: [36, 30, 36, 46],
    info: { title: `${titulo} ${referencia}`, author: empresa.nome },
    defaultStyle: {
      font: 'Roboto',
      fontSize: 9.5,
      lineHeight: 1.2,
      color: CORES.texto,
    },
    content: conteudo.filter((item): item is Content => item !== null),
    footer: (pagina: number, paginas: number) => ({
      margin: [36, 12, 36, 0],
      columns: [
        {
          text: `${empresa.nome} · ${referencia} · Emitido em ${dataHora(emitidoEm)}`,
          fontSize: 7.5,
          color: CORES.rotulo,
          width: '*',
        },
        {
          text: `Página ${pagina} de ${paginas}`,
          fontSize: 7.5,
          color: CORES.rotulo,
          alignment: 'right',
          width: 70,
        },
      ],
    }),
  };
}

/** Só o que foi registrado: valores antigos em texto livre saem como estão. */
export function rotuloQualidade(valor?: string | null): string | null {
  const texto = valor?.trim();
  if (!texto) return null;
  const rotulos: Record<string, string> = { GRAUDA: 'Graúda', MEDIA: 'Média', MIUDA: 'Miúda' };
  return rotulos[texto] ?? texto;
}
