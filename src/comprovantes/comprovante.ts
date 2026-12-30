import { Prisma, StatusFinanceiro, TipoTransacao } from '@prisma/client';
import { publicPaymentNote } from '../common/utils/public-payment-note';
import { romaneioVisivel } from '../common/utils/referencia-documental';

/** Regras do comprovante: leitura dos lançamentos persistidos, sem gravação e sem recálculo de títulos. */

export const EMPRESA = 'HMN FRUTAS';

export type Natureza = 'PAGAMENTO' | 'RECEBIMENTO';
export type Situacao = 'VALIDO' | 'ESTORNADO' | 'CANCELADO';
export type Quitacao = 'INTEGRAL' | 'PARCIAL' | 'QUITACAO';

const pessoa = { select: { id: true, nome: true, telefone: true } } as const;
const fornecedor = {
  select: { id: true, nome: true, sobrenome: true, telefone: true },
} as const;
const compra = {
  select: { numeroFolha: true, status: true, clienteNomeSnapshot: true },
} as const;
const venda = {
  select: {
    numeroRomaneio: true,
    numeroPedido: true,
    compraOrigemNumeroFolha: true,
    status: true,
    clienteNomeSnapshot: true,
  },
} as const;

export const incluirComprovante = {
  cliente: pessoa,
  fornecedor,
  transacao: {
    include: {
      cliente: pessoa,
      fornecedor,
      compra,
      venda,
      acordoOrigem: {
        select: {
          id: true,
          titulos: {
            select: {
              transacao: { select: { descricao: true, compra, venda } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.PagamentoTransacaoInclude;

export type PagamentoComprovante = Prisma.PagamentoTransacaoGetPayload<{
  include: typeof incluirComprovante;
}>;

type Operacao = Pick<
  PagamentoComprovante['transacao'],
  'descricao' | 'compra' | 'venda'
>;

/** Referência documental da operação, com os mesmos números impressos nos romaneios. */
export function referenciaDaOperacao(titulo: Operacao): string {
  if (titulo.compra)
    return titulo.compra.numeroFolha?.trim()
      ? `Compra · Folha ${titulo.compra.numeroFolha.trim()}`
      : 'Compra';
  if (titulo.venda) {
    const romaneio = romaneioVisivel(titulo.venda);
    if (romaneio) return `Venda · Romaneio ${romaneio}`;
    const pedido = titulo.venda.numeroPedido?.trim();
    return pedido ? `Venda · Pedido ${pedido}` : 'Venda';
  }
  return titulo.descricao?.trim() || 'Lançamento avulso';
}

export function referenciaDoPagamento(p: PagamentoComprovante): string {
  const acordo = p.transacao.acordoOrigem;
  if (!acordo) return referenciaDaOperacao(p.transacao);
  return `Acordo financeiro ${acordo.id.slice(0, 8).toUpperCase()}`;
}

/** Operações abrangidas pelo acordo: somente as referências, porque o valor pago não é rateado entre elas. */
export function operacoesDoAcordo(p: PagamentoComprovante): string[] {
  return (p.transacao.acordoOrigem?.titulos ?? []).map(({ transacao }) =>
    referenciaDaOperacao(transacao),
  );
}

export interface Contraparte {
  id: string | null;
  tipo: 'CLIENTE' | 'FORNECEDOR';
  nome: string;
  telefone: string | null;
}

/**
 * Quem pagou ou recebeu de fato: a pessoa gravada no próprio lançamento. Se o titular da operação foi
 * trocado depois, o comprovante continua no nome original. O cadastro do título só é usado quando o
 * lançamento antigo não guardou a pessoa.
 */
export function contraparteDoPagamento(
  p: PagamentoComprovante,
): Contraparte | null {
  const t = p.transacao;
  // Uma compra pode ter cliente vinculado; quem recebe o pagamento dela é o fornecedor.
  const fornecedorPrimeiro = t.tipo === TipoTransacao.SAIDA;
  for (const origem of [p, t]) {
    const daEmpresa: (Contraparte | null)[] = [
      origem.fornecedor && {
        id: origem.fornecedor.id,
        tipo: 'FORNECEDOR',
        nome: [origem.fornecedor.nome, origem.fornecedor.sobrenome]
          .filter(Boolean)
          .join(' '),
        telefone: origem.fornecedor.telefone,
      },
      origem.cliente && {
        id: origem.cliente.id,
        tipo: 'CLIENTE',
        nome: origem.cliente.nome,
        telefone: origem.cliente.telefone,
      },
    ];
    if (!fornecedorPrimeiro) daEmpresa.reverse();
    const encontrada = daEmpresa.find((item) => item !== null);
    if (encontrada) return encontrada;
  }
  const nome = (t.compra ?? t.venda)?.clienteNomeSnapshot?.trim();
  if (!nome) return null;
  return {
    id: null,
    tipo: t.compra ? 'FORNECEDOR' : 'CLIENTE',
    nome,
    telefone: null,
  };
}

/** Nome completo em um retrato auditado do cadastro; nulo quando o retrato não traz o nome. */
export function nomeNoCadastro(
  cadastro: Record<string, unknown> | null,
): string | null {
  const partes = [cadastro?.nome, cadastro?.sobrenome].filter(
    (parte): parte is string => typeof parte === 'string' && parte !== '',
  );
  return cadastro?.nome && partes.length ? partes.join(' ') : null;
}

/** Número curto e estável: deriva da identidade gravada, então toda reemissão traz o mesmo. */
export function numeroComprovante(
  prefixo: 'PAG' | 'REC' | 'EST',
  id: string,
): string {
  const hex = id.replace(/-/g, '').toUpperCase();
  return `${prefixo}-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

/**
 * Integral: um único lançamento cobriu todo o título. Quitação: encerrou o saldo depois de pagamentos
 * anteriores ou de saldo dispensado. Usa o saldo gravado no momento do pagamento, nunca o saldo atual.
 */
export function quitacaoDoPagamento(
  p: Pick<PagamentoComprovante, 'valorRestanteApos' | 'createdAt'> & {
    transacao: Pick<
      PagamentoComprovante['transacao'],
      'valorBaixado' | 'baixadoEm'
    >;
  },
  pagoAntes: Prisma.Decimal,
): Quitacao {
  if (p.valorRestanteApos.gt(0)) return 'PARCIAL';
  const { valorBaixado, baixadoEm } = p.transacao;
  const saldoDispensado =
    valorBaixado.gt(0) && baixadoEm !== null && baixadoEm <= p.createdAt;
  return pagoAntes.gt(0) || saldoDispensado ? 'QUITACAO' : 'INTEGRAL';
}

export function situacaoDoPagamento(
  p: PagamentoComprovante,
  estornado: boolean,
): Situacao {
  if (estornado) return 'ESTORNADO';
  return p.transacao.statusFinanceiro === StatusFinanceiro.CANCELADO
    ? 'CANCELADO'
    : 'VALIDO';
}

/** Caracteres fora da codificação das fontes do PDF sairiam ilegíveis; emojis são retirados. */
export function textoImprimivel(valor: string | null | undefined): string {
  return (valor ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2028\u2029]/g, '\n')
    .replace(
      /[^\n\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/g,
      '',
    )
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function observacaoPublica(valor: string | null): string {
  return textoImprimivel(publicPaymentNote(valor));
}
