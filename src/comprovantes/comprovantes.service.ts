import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import PdfPrinter from 'pdfmake';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import { marcaEstornoId } from '../financeiro/estorno-pagamento.service';
import { operacaoPagamentoId } from '../financeiro/pagamentos-selecionados.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  contraparteDoPagamento,
  nomeNoCadastro,
  incluirComprovante,
  numeroComprovante,
  observacaoPublica,
  operacoesDoAcordo,
  quitacaoDoPagamento,
  referenciaDoPagamento,
  situacaoDoPagamento,
  textoImprimivel,
  type Contraparte,
  type Natureza,
  type PagamentoComprovante,
  type Quitacao,
  type Situacao,
} from './comprovante';
import {
  buildComprovanteTemplate,
  TITULOS,
  type DadosComprovante,
} from './comprovante.template';
import type { EmitirComprovanteDto } from './dto';

const PdfPrinterClass = PdfPrinter as unknown as {
  new (fonts: Record<string, unknown>): {
    createPdfKitDocument: (
      docDefinition: TDocumentDefinitions,
    ) => NodeJS.ReadableStream & { end(): void };
  };
};

export interface Lancamento {
  pagamento: PagamentoComprovante;
  numero: string;
  referencia: string;
  quitacao: Quitacao;
  situacao: Situacao;
  estorno: { id: string; numero: string; efetuadoEm: Date } | null;
}

interface OperacaoAgrupada {
  /** Identidade durável da operação: chave primária da auditoria gravada junto com os pagamentos. */
  id: string;
  lancamentos: Lancamento[];
}

export interface Contexto {
  natureza: Natureza;
  contraparte: Contraparte;
  lancamento: Lancamento;
  operacao: OperacaoAgrupada | null;
}

export interface PdfComprovante {
  buffer: Buffer;
  nomeArquivo: string;
}

const soma = (lancamentos: Lancamento[]) =>
  lancamentos.reduce(
    (total, item) => total.add(item.pagamento.valor),
    new Prisma.Decimal(0),
  );

/** Total e situação do conjunto: lançamento estornado nunca entra no valor de um comprovante válido. */
export function consolidar(lancamentos: Lancamento[]): {
  valor: Prisma.Decimal;
  situacao: Situacao;
} {
  const validos = lancamentos.filter((item) => item.situacao === 'VALIDO');
  if (validos.length) return { valor: soma(validos), situacao: 'VALIDO' };
  return {
    valor: soma(lancamentos),
    situacao: lancamentos.some((item) => item.situacao === 'CANCELADO')
      ? 'CANCELADO'
      : 'ESTORNADO',
  };
}

const objeto = (valor: Prisma.JsonValue | undefined) =>
  valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : null;

function idsDaOperacao(depois: Prisma.JsonValue): string[] {
  const itens = objeto(objeto(depois)?.operacao)?.itens;
  if (!Array.isArray(itens)) return [];
  return itens.flatMap((item) => {
    const id = objeto(item)?.pagamentoId;
    return typeof id === 'string' ? [id] : [];
  });
}

@Injectable()
export class ComprovantesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Dados para a tela: o que pode ser emitido a partir deste lançamento. */
  async consultar(pagamentoId: string, atorId: string) {
    const contexto = await this.ler(pagamentoId, atorId);
    const { natureza, contraparte, lancamento, operacao } = contexto;
    const { pagamento } = lancamento;
    const conjunto = operacao ? consolidar(operacao.lancamentos) : null;
    return {
      pagamentoId: pagamento.id,
      versao: this.versao(contexto),
      numero: lancamento.numero,
      natureza,
      titulo: TITULOS[natureza],
      situacao: lancamento.situacao,
      quitacao: lancamento.quitacao,
      contraparte,
      referencia: lancamento.referencia,
      valor: pagamento.valor.toFixed(2),
      formaPagamento: pagamento.formaPagamento,
      efetuadoEm: pagamento.pagoEm.toISOString(),
      possuiObservacoes: observacaoPublica(pagamento.observacoes) !== '',
      operacao:
        operacao && conjunto
          ? {
              numero: this.numeroDaOperacao(natureza, operacao),
              quantidade: operacao.lancamentos.length,
              valor: conjunto.valor.toFixed(2),
              situacao: conjunto.situacao,
            }
          : null,
      estorno: lancamento.estorno
        ? {
            numero: lancamento.estorno.numero,
            efetuadoEm: lancamento.estorno.efetuadoEm.toISOString(),
          }
        : null,
    };
  }

  /**
   * Muda quando qualquer dado impresso muda (estorno, cancelamento, folha, observação). A tela compara
   * antes de baixar ou compartilhar, para nunca entregar um PDF que deixou de valer.
   */
  private versao(contexto: Contexto): string {
    const itens = contexto.operacao?.lancamentos ?? [contexto.lancamento];
    const impresso = itens.map((item) => ({
      ...this.comuns({ ...contexto, lancamento: item }, [item]),
      efetuadoEm: item.pagamento.pagoEm,
      estorno: item.estorno,
      observacoes: observacaoPublica(item.pagamento.observacoes),
    }));
    return createHash('sha256').update(JSON.stringify(impresso)).digest('hex');
  }

  async emitir(
    pagamentoId: string,
    atorId: string,
    opcoes: EmitirComprovanteDto = {},
  ): Promise<PdfComprovante> {
    const contexto = await this.ler(pagamentoId, atorId);
    const { natureza, lancamento } = contexto;
    if (opcoes.escopo === 'OPERACAO' && !contexto.operacao)
      throw new ConflictException({
        code: 'SEM_OPERACAO_VINCULADA',
        message:
          'Este lançamento não faz parte de um pagamento de várias cargas.',
      });
    const operacao = opcoes.escopo === 'OPERACAO' ? contexto.operacao : null;
    const lancamentos = operacao?.lancamentos ?? [lancamento];
    const { valor, situacao } = consolidar(lancamentos);
    return this.gerar({
      ...this.comuns(contexto, lancamentos),
      tipo: natureza,
      numero: operacao
        ? this.numeroDaOperacao(natureza, operacao)
        : lancamento.numero,
      situacao,
      valor,
      efetuadoEm: lancamento.pagamento.pagoEm,
      // Na operação completa, cada linha da composição já informa o próprio estorno.
      estorno: operacao ? null : lancamento.estorno,
      // A anotação pode ser interna: só entra no documento quando o usuário escolhe incluir.
      observacoes:
        opcoes.observacoes === 'sim'
          ? observacaoPublica(lancamento.pagamento.observacoes) || null
          : null,
    });
  }

  /** Documento do estorno, vinculado ao lançamento original. O motivo é interno e não é impresso. */
  async emitirEstorno(
    pagamentoId: string,
    atorId: string,
  ): Promise<PdfComprovante> {
    const contexto = await this.ler(pagamentoId, atorId);
    const { lancamento } = contexto;
    if (!lancamento.estorno)
      throw new ConflictException({
        code: 'PAGAMENTO_NAO_ESTORNADO',
        message: 'Este lançamento não foi estornado.',
      });
    return this.gerar({
      ...this.comuns(contexto, [lancamento]),
      tipo: 'ESTORNO',
      numero: lancamento.estorno.numero,
      situacao: 'ESTORNADO',
      valor: lancamento.pagamento.valor,
      efetuadoEm: lancamento.estorno.efetuadoEm,
      observacoes: null,
      original: {
        numero: lancamento.numero,
        efetuadoEm: lancamento.pagamento.pagoEm,
      },
    });
  }

  private comuns(
    { natureza, contraparte, lancamento }: Contexto,
    lancamentos: Lancamento[],
  ) {
    return {
      natureza,
      contraparte: textoImprimivel(contraparte.nome),
      formaPagamento: lancamento.pagamento.formaPagamento,
      lancamentos: lancamentos.map((item) => ({
        numero: item.numero,
        referencia: textoImprimivel(item.referencia),
        valor: item.pagamento.valor,
        quitacao: item.quitacao,
        situacao: item.situacao,
        estornadoEm: item.estorno?.efetuadoEm ?? null,
      })),
      operacoesDoAcordo: operacoesDoAcordo(lancamento.pagamento).map(
        textoImprimivel,
      ),
      operacaoComercialCancelada: lancamentos.some(
        ({ pagamento: { transacao } }) =>
          transacao.compra?.status === 'CANCELADA' ||
          transacao.venda?.status === 'CANCELADA',
      ),
    };
  }

  numeroDaOperacao(natureza: Natureza, operacao: OperacaoAgrupada) {
    return numeroComprovante(
      natureza === 'PAGAMENTO' ? 'PAG' : 'REC',
      operacao.id,
    );
  }

  /**
   * Toda a leitura acontece numa única fotografia do banco, em transação somente leitura: o próprio
   * PostgreSQL recusa qualquer gravação durante a emissão.
   */
  private ler(pagamentoId: string, atorId: string): Promise<Contexto> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const ator = await tx.user.findUnique({
          where: { id: atorId },
          select: { id: true },
        });
        if (!ator)
          throw new ForbiddenException(
            'Usuário sem acesso aos comprovantes financeiros.',
          );
        return this.lerContexto(tx, pagamentoId);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** Leitura de um lançamento dentro de uma transação somente leitura já aberta. */
  async lerContexto(
    tx: Prisma.TransactionClient,
    pagamentoId: string,
  ): Promise<Contexto> {
    const pagamento = await tx.pagamentoTransacao.findUnique({
      where: { id: pagamentoId },
      include: incluirComprovante,
    });
    if (!pagamento) throw new NotFoundException('Pagamento não encontrado.');
    if (pagamento.valor.lte(0))
      throw new ConflictException({
        code: 'LANCAMENTO_DE_ESTORNO',
        message:
          'Este lançamento é um estorno. Emita o documento a partir do pagamento original.',
      });
    const contraparte = await this.lerContraparte(tx, pagamento);
    if (!contraparte)
      throw new ConflictException({
        code: 'SEM_CONTRAPARTE',
        message:
          'Este lançamento não tem cliente nem fornecedor vinculado (por exemplo, uma despesa operacional) e não gera comprovante.',
      });
    const natureza: Natureza =
      pagamento.transacao.tipo === 'SAIDA' ? 'PAGAMENTO' : 'RECEBIMENTO';
    const operacao = await this.lerOperacao(tx, pagamento.id);
    const pagamentos = operacao?.pagamentos ?? [pagamento];
    const lancamentos = await this.classificar(tx, pagamentos, natureza);
    const lancamento = lancamentos.find(
      (item) => item.pagamento.id === pagamento.id,
    );
    if (!lancamento)
      throw new ConflictException('Registro da operação indisponível.');
    return {
      natureza,
      contraparte,
      lancamento,
      operacao: operacao ? { id: operacao.id, lancamentos } : null,
    };
  }

  /**
   * Quem pagou ou recebeu, com o nome que tinha na data do pagamento. Alterar o cadastro ou o titular
   * depois não troca a pessoa de um comprovante antigo.
   */
  private async lerContraparte(
    tx: Prisma.TransactionClient,
    pagamento: PagamentoComprovante,
  ): Promise<Contraparte | null> {
    // A auditoria usa o relógio do banco: comparar com a auditoria do próprio pagamento evita que o
    // fuso configurado no servidor desloque a comparação.
    const registro = await tx.auditoriaOperacional.findFirst({
      where: { entidade: 'PagamentoTransacao', entidadeId: pagamento.id },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    const registradoEm = registro?.createdAt ?? pagamento.createdAt;
    let origem = pagamento;
    if (!pagamento.clienteId && !pagamento.fornecedorId) {
      // Lançamento antigo sem a pessoa gravada: vale o titular que o título tinha na época.
      const titulo = await this.registroAnterior(
        tx,
        'Transacao',
        pagamento.transacaoId,
        registradoEm,
      );
      const id = (valor: Prisma.JsonValue | undefined) =>
        typeof valor === 'string' ? valor : null;
      const fornecedorId = id(titulo?.fornecedorId);
      const clienteId = id(titulo?.clienteId);
      origem = {
        ...pagamento,
        fornecedor: fornecedorId
          ? await tx.fornecedor.findUnique({
              where: { id: fornecedorId },
              ...incluirComprovante.fornecedor,
            })
          : null,
        cliente: clienteId
          ? await tx.cliente.findUnique({
              where: { id: clienteId },
              ...incluirComprovante.cliente,
            })
          : null,
      };
    }
    const atual = contraparteDoPagamento(origem);
    if (!atual?.id) return atual;
    const cadastro = await this.registroAnterior(
      tx,
      atual.tipo === 'CLIENTE' ? 'Cliente' : 'Fornecedor',
      atual.id,
      registradoEm,
    );
    return { ...atual, nome: nomeNoCadastro(cadastro) ?? atual.nome };
  }

  /** Como o registro estava em uma data: o "antes" da primeira alteração auditada depois dela. */
  private async registroAnterior(
    tx: Prisma.TransactionClient,
    entidade: 'Cliente' | 'Fornecedor' | 'Transacao',
    entidadeId: string,
    data: Date,
  ) {
    const alteracao = await tx.auditoriaOperacional.findFirst({
      where: {
        entidade,
        entidadeId,
        createdAt: { gt: data },
        antes: { not: Prisma.DbNull },
      },
      orderBy: { createdAt: 'asc' },
      select: { antes: true },
    });
    return objeto(alteracao?.antes ?? undefined);
  }

  /** Só agrupa com vínculo gravado: a auditoria da operação lista exatamente estes pagamentos. */
  private async lerOperacao(tx: Prisma.TransactionClient, pagamentoId: string) {
    const autoria = await tx.auditoriaOperacional.findFirst({
      where: {
        entidade: 'PagamentoTransacao',
        entidadeId: pagamentoId,
        acao: 'PAGAMENTO',
      },
      select: { atorId: true, chave: true },
    });
    if (!autoria?.chave) return null;
    const registro = await tx.auditoriaOperacional.findUnique({
      where: { id: operacaoPagamentoId(autoria.atorId, autoria.chave) },
      select: { id: true, depois: true },
    });
    if (!registro) return null;
    const ids = idsDaOperacao(registro.depois);
    if (ids.length < 2 || !ids.includes(pagamentoId)) return null;
    const encontrados = await tx.pagamentoTransacao.findMany({
      where: { id: { in: ids } },
      include: incluirComprovante,
    });
    const pagamentos = ids.flatMap(
      (id) => encontrados.find((item) => item.id === id) ?? [],
    );
    if (pagamentos.length !== ids.length)
      throw new ConflictException('Registro da operação indisponível.');
    return { id: registro.id, pagamentos };
  }

  private async classificar(
    tx: Prisma.TransactionClient,
    pagamentos: PagamentoComprovante[],
    natureza: Natureza,
  ): Promise<Lancamento[]> {
    const marcas = await tx.auditoriaOperacional.findMany({
      where: { id: { in: pagamentos.map((item) => marcaEstornoId(item.id)) } },
      select: { entidadeId: true, depois: true, createdAt: true },
    });
    const irmaos = await tx.pagamentoTransacao.findMany({
      where: { transacaoId: { in: pagamentos.map((p) => p.transacaoId) } },
      select: {
        id: true,
        transacaoId: true,
        valor: true,
        createdAt: true,
        pagoEm: true,
      },
    });
    return pagamentos.map((pagamento) => {
      const marca = marcas.find((item) => item.entidadeId === pagamento.id);
      const depois = marca?.depois;
      const estornoId =
        depois && typeof depois === 'object' && !Array.isArray(depois)
          ? depois.estornoId
          : null;
      const reversao = irmaos.find((item) => item.id === estornoId);
      const pagoAntes = irmaos
        .filter(
          (item) =>
            item.transacaoId === pagamento.transacaoId &&
            item.id !== pagamento.id &&
            item.createdAt < pagamento.createdAt,
        )
        .reduce((total, item) => total.add(item.valor), new Prisma.Decimal(0));
      return {
        pagamento,
        numero: numeroComprovante(
          natureza === 'PAGAMENTO' ? 'PAG' : 'REC',
          pagamento.id,
        ),
        referencia: referenciaDoPagamento(pagamento),
        quitacao: quitacaoDoPagamento(pagamento, pagoAntes),
        situacao: situacaoDoPagamento(pagamento, marca !== undefined),
        estorno: reversao
          ? {
              id: reversao.id,
              numero: numeroComprovante('EST', reversao.id),
              efetuadoEm: reversao.pagoEm,
            }
          : null,
      };
    });
  }

  private gerar(dados: DadosComprovante): Promise<PdfComprovante> {
    const printer = new PdfPrinterClass({
      Roboto: {
        normal: 'Helvetica',
        bold: 'Helvetica-Bold',
        italics: 'Helvetica-Oblique',
        bolditalics: 'Helvetica-BoldOblique',
      },
    });
    const pdf = printer.createPdfKitDocument(buildComprovanteTemplate(dados));
    const sufixo =
      dados.tipo !== 'ESTORNO' && dados.situacao !== 'VALIDO'
        ? `-${dados.situacao}`
        : '';
    return new Promise((resolve, reject) => {
      const partes: Buffer[] = [];
      pdf.on('data', (parte: Buffer) => partes.push(parte));
      pdf.on('end', () =>
        resolve({
          buffer: Buffer.concat(partes),
          nomeArquivo: `HMN-COMPROVANTE-${dados.numero}${sufixo}.pdf`,
        }),
      );
      pdf.on('error', reject);
      pdf.end();
    });
  }
}
