import { estaArquivada } from '../common/utils/arquivo-operacao';
import { stockBalance, assertStockTransition } from '../common/utils/stock-transaction';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  Role,
  StatusCompra,
  StatusFinanceiro,
  StatusVenda,
  TipoIntencaoOperacional,
  TipoTransacao,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertExpectedVersion } from '../common/utils/operational-version';
import { RetornoEstoque, SaldoFinanceiro, type EncerrarSaldoDto } from '../common/dto/decisao-gestao.dto';
import { baixarSaldoTitulo, resumoFinanceiro, somaPagamentos } from '../common/utils/gestao-saldo';
import {
  assertFinancialConsistency,
  openFinancialStatuses,
} from '../financeiro/financial-state';
import {
  withOperationalIntention,
  type CreationIntent,
} from '../common/utils/operational-intention';
import {
  TipoCadastro,
  type ExcluirCadastroDto,
  type SituacaoCadastroDto,
  type CancelarCompraDto,
  type ConsultarAuditoriaDto,
} from './gestao.dto';
const entities = {
  CLIENTE: 'Cliente',
  FORNECEDOR: 'Fornecedor',
  FAZENDA: 'FazendaFornecedor',
} as const;
/** Primeiro vínculo que impede apagar o cadastro; a mesma função decide no gatilho do banco. */
async function vinculoImpeditivo(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  entidade: string,
  id: string,
): Promise<string | null> {
  const [linha] = await db.$queryRaw<{ vinculo: string | null }[]>(
    Prisma.sql`SELECT hmn_11_registry_dependency(${entidade}::text,${id}::text) AS vinculo`,
  );
  return linha.vinculo;
}
@Injectable()
export class GestaoService {
  constructor(private readonly prisma: PrismaService) {}
  async admin(actorId: string): Promise<void> {
    const actor = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: { role: true },
    });
    if (actor?.role !== Role.ADMIN)
      throw new ForbiddenException(
        'Ação disponível exclusivamente para ADMIN.',
      );
  }
  async cadastro(tipo: TipoCadastro, id: string) {
    const value =
      tipo === TipoCadastro.CLIENTE
        ? await this.prisma.cliente.findUnique({ where: { id } })
        : tipo === TipoCadastro.FORNECEDOR
          ? await this.prisma.fornecedor.findUnique({ where: { id } })
          : await this.prisma.fazendaFornecedor.findUnique({ where: { id } });
    if (!value) throw new NotFoundException('Cadastro não encontrado');
    return {
      id: value.id,
      nome: value.nome,
      ativo: value.ativo,
      updatedAt: value.updatedAt,
      vinculos:
        tipo === TipoCadastro.FAZENDA ? null : await this.vinculos(tipo, id),
    };
  }
  /** O que permanece preservado quando o cadastro sai das listas. Somente leitura. */
  private async vinculos(
    tipo: TipoCadastro.CLIENTE | TipoCadastro.FORNECEDOR,
    id: string,
  ) {
    const cliente = tipo === TipoCadastro.CLIENTE;
    const pessoa = cliente ? { clienteId: id } : { fornecedorId: id };
    const natureza = cliente ? TipoTransacao.ENTRADA : TipoTransacao.SAIDA;
    const [vendas, compras, pago, aberto, acordos, impedimento] =
      await Promise.all([
        cliente ? this.prisma.venda.count({ where: { clienteId: id } }) : 0,
        this.prisma.compra.count({ where: pessoa }),
        this.prisma.pagamentoTransacao.aggregate({
          where: { transacao: { ...pessoa, tipo: natureza } },
          _sum: { valor: true },
        }),
        this.prisma.transacao.aggregate({
          where: {
            ...pessoa,
            tipo: natureza,
            statusFinanceiro: { in: openFinancialStatuses },
            valorRestante: { gt: 0 },
            substituidaPorAcordoId: null,
          },
          _sum: { valorRestante: true },
          _count: { _all: true },
        }),
        this.prisma.acordoFinanceiro.count({
          where: { tipo: natureza, contraparteId: id },
        }),
        vinculoImpeditivo(this.prisma, entities[tipo], id),
      ]);
    const operacoes = cliente ? vendas : compras;
    return {
      operacoes,
      acordos,
      totalPago: new Prisma.Decimal(pago._sum.valor ?? 0).toFixed(2),
      saldoPendente: new Prisma.Decimal(aberto._sum.valorRestante ?? 0).toFixed(
        2,
      ),
      titulosAbertos: aberto._count._all,
      possuiMovimentacoes: impedimento !== null && impedimento !== 'FAZENDA',
      exclusaoDefinitiva: impedimento === null,
    };
  }
  async historico(actorId: string, query: ConsultarAuditoriaDto) {
    await this.admin(actorId);
    const allowed = [
      'Cliente',
      'Fornecedor',
      'FazendaFornecedor',
      'Compra',
      'Venda',
      'Transacao',
      'PagamentoTransacao',
      'PagamentoSelecionado',
      'LancamentoManual',
      'DespesaOperacional',
      'PerdaEstoque',
      'AcordoFinanceiro',
    ];
    if (query.entidade && !allowed.includes(query.entidade))
      throw new BadRequestException('Entidade inválida');
    const page = query.page ?? 1,
      where = { entidade: query.entidade, entidadeId: query.registroId };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.auditoriaOperacional.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * 30,
        take: 30,
      }),
      this.prisma.auditoriaOperacional.count({ where }),
    ]);
    return {
      items,
      pagination: {
        page,
        pageSize: 30,
        total,
        totalPages: Math.ceil(total / 30),
      },
    };
  }
  async situacao(
    tipo: TipoCadastro,
    id: string,
    data: SituacaoCadastroDto,
    actorId: string,
    intent: CreationIntent,
  ) {
    await this.admin(actorId);
    const entidade = entities[tipo];
    return withOperationalIntention(
      this.prisma,
      actorId,
      TipoIntencaoOperacional.CADASTRO_SITUACAO,
      { tipo, id, ...data },
      { ...intent, contexto: entidade + ':' + id },
      async (tx) => {
        const current =
          tipo === TipoCadastro.CLIENTE
            ? await tx.cliente.findUnique({ where: { id } })
            : tipo === TipoCadastro.FORNECEDOR
              ? await tx.fornecedor.findUnique({ where: { id } })
              : await tx.fazendaFornecedor.findUnique({ where: { id } });
        if (!current) throw new NotFoundException('Cadastro não encontrado');
        if (
          current.updatedAt.toISOString() !==
          new Date(data.updatedAtEsperado).toISOString()
        )
          throw new ConflictException(
            'Cadastro alterado. Atualize os dados e revise antes de confirmar.',
          );
        if (current.ativo === data.ativo)
          throw new ConflictException(
            data.ativo
              ? 'Cadastro já está ativo.'
              : 'Cadastro já está inativo.',
          );
        const where = { id, updatedAt: current.updatedAt },
          changes = {
            ativo: data.ativo,
            updatedAt: new Date(
              Math.max(Date.now(), current.updatedAt.getTime() + 1),
            ),
          };
        const claimed =
          tipo === TipoCadastro.CLIENTE
            ? await tx.cliente.updateMany({ where, data: changes })
            : tipo === TipoCadastro.FORNECEDOR
              ? await tx.fornecedor.updateMany({ where, data: changes })
              : await tx.fazendaFornecedor.updateMany({ where, data: changes });
        if (claimed.count !== 1)
          throw new ConflictException('Cadastro alterado por outro usuário.');
        const result =
          tipo === TipoCadastro.CLIENTE
            ? await tx.cliente.findUniqueOrThrow({ where: { id } })
            : tipo === TipoCadastro.FORNECEDOR
              ? await tx.fornecedor.findUniqueOrThrow({ where: { id } })
              : await tx.fazendaFornecedor.findUniqueOrThrow({ where: { id } });
        return result;
      },
      async () => ({}),
    );
  }
  /** Apaga o cadastro que nunca teve vínculo. Com qualquer histórico, só a exclusão lógica é possível. */
  async excluirDefinitivamente(
    tipo: TipoCadastro,
    id: string,
    data: ExcluirCadastroDto,
    actorId: string,
    intent: CreationIntent,
  ) {
    await this.admin(actorId);
    if (tipo === TipoCadastro.FAZENDA)
      throw new BadRequestException(
        'Fazendas não podem ser apagadas em definitivo.',
      );
    const entidade = entities[tipo];
    return withOperationalIntention(
      this.prisma,
      actorId,
      TipoIntencaoOperacional.CADASTRO_SITUACAO,
      { tipo, id, definitiva: true, ...data },
      { ...intent, contexto: entidade + ':' + id },
      async (tx) => {
        // Trava o cadastro antes de conferir: quem estiver criando vínculo termina primeiro ou espera.
        await tx.$queryRaw(
          tipo === TipoCadastro.CLIENTE
            ? Prisma.sql`SELECT id FROM "Cliente" WHERE id=${id} FOR UPDATE`
            : Prisma.sql`SELECT id FROM "Fornecedor" WHERE id=${id} FOR UPDATE`,
        );
        const current =
          tipo === TipoCadastro.CLIENTE
            ? await tx.cliente.findUnique({ where: { id } })
            : await tx.fornecedor.findUnique({ where: { id } });
        if (!current) throw new NotFoundException('Cadastro não encontrado');
        if (
          current.updatedAt.toISOString() !==
          new Date(data.updatedAtEsperado).toISOString()
        )
          throw new ConflictException(
            'Cadastro alterado. Atualize os dados e revise antes de confirmar.',
          );
        if ((await vinculoImpeditivo(tx, entidade, id)) !== null)
          throw new ConflictException(
            'Este cadastro possui histórico e não pode ser apagado em definitivo. Revise e confirme a exclusão com histórico preservado.',
          );
        const where = { id, updatedAt: current.updatedAt };
        const apagado =
          tipo === TipoCadastro.CLIENTE
            ? await tx.cliente.deleteMany({ where })
            : await tx.fornecedor.deleteMany({ where });
        if (apagado.count !== 1)
          throw new ConflictException('Cadastro alterado por outro usuário.');
        return { id, nome: current.nome, excluido: true };
      },
      () => Promise.resolve({}),
    );
  }
  async cancelarCompra(
    id: string,
    data: CancelarCompraDto,
    actorId: string,
    intent: CreationIntent,
  ) {
    await this.admin(actorId);
    return withOperationalIntention(
      this.prisma,
      actorId,
      TipoIntencaoOperacional.COMPRA_CANCELAR,
      { id, ...data },
      { ...intent, contexto: 'Compra:' + id },
      async (tx) => {
        await assertExpectedVersion(tx, 'COMPRA', id, data.versaoEsperada);
        const compra = await tx.compra.findUniqueOrThrow({
          where: { id },
          include: { transacoes: { include: { pagamentos: true } } },
        });
        if (compra.status !== StatusCompra.FECHADA)
          throw new ConflictException(
            'Somente compra fechada pode ser cancelada; a operação pode já estar cancelada.',
          );
        if (compra.transacoes.length !== 1)
          throw new ConflictException('Estrutura financeira inconsistente.');
        const title = compra.transacoes[0];
        const comPagamento = title.pagamentos.length > 0 || new Prisma.Decimal(title.valorPago ?? 0).gt(0);
        const emAcordo = title.substituidaPorAcordoId !== null || title.acordoOrigemId !== null;
        const vendasAtivas = await tx.venda.count({
          where: { compraOrigemId: id, status: { not: StatusVenda.CANCELADA } },
        });
        const perdas = await tx.perdaEstoque.count({
          where: { compraOrigemId: id, estado: 'EFETIVA' },
        });
        const legado = data.retornoEstoque === undefined && data.saldoFinanceiro === undefined;
        if (legado && (comPagamento || emAcordo || vendasAtivas > 0 || perdas > 0))
          throw new BadRequestException(
            'Informe o destino da mercadoria e do saldo financeiro para cancelar esta compra.',
          );
        if (emAcordo && data.saldoFinanceiro === SaldoFinanceiro.ENCERRAR)
          throw new ConflictException(
            'O saldo desta compra pertence a um acordo financeiro e permanece no acordo. Escolha manter o saldo.',
          );
        const devolver = (data.retornoEstoque ?? RetornoEstoque.RETORNAR) === RetornoEstoque.RETORNAR;
        if (devolver) {
          // Só se devolve ao fornecedor o que ainda está fisicamente na origem: nada vendido a terceiros, nada perdido.
          if (vendasAtivas > 0)
            throw new ConflictException(
              'Parte desta mercadoria já foi vendida. Cancele mantendo a mercadoria no estoque, ou cancele antes as vendas vinculadas.',
            );
          if (perdas > 0)
            throw new ConflictException(
              'Esta compra possui perdas físicas efetivas. Cancele mantendo a mercadoria no estoque.',
            );
          const saldo = await stockBalance(tx);
          assertStockTransition(saldo, saldo.sub(compra.kgBruto), 'global');
        }
        if (!emAcordo) assertFinancialConsistency(title, somaPagamentos(title));
        const result = await tx.compra.update({
          where: { id },
          data: {
            status: StatusCompra.CANCELADA,
            canceladoEm: new Date(),
            motivoCancelamento: data.motivo,
            cancelamentoMantemEstoque: !devolver,
          },
        });
        if (legado) {
          await tx.transacao.updateMany({
            where: { compraId: id },
            data: {
              statusFinanceiro: StatusFinanceiro.CANCELADO,
              valorRestante: new Prisma.Decimal(0),
              descricao: 'CANCELADA - ' + compra.numeroFolha,
            },
          });
        } else if (
          !emAcordo &&
          data.saldoFinanceiro === SaldoFinanceiro.ENCERRAR &&
          new Prisma.Decimal(title.valorRestante ?? 0).gt(0)
        ) {
          await baixarSaldoTitulo(tx, title, data.motivo);
        }
        return result;
      },
      async () => ({}),
    );
  }
  /** Fotografia de gestão: separa valor original/atual, caixa realizado, saldo ativo, baixa e excedente. */
  async resumo(tipo: 'VENDA' | 'COMPRA', id: string, actorId: string) {
    const actor = await this.prisma.user.findUnique({ where: { id: actorId }, select: { role: true } });
    const admin = actor?.role === Role.ADMIN;
    return this.prisma.$transaction(async (tx) => {
      const where = tipo === 'VENDA' ? { vendaId: id } : { compraId: id };
      const titles = await tx.transacao.findMany({ where, include: { pagamentos: true }, orderBy: { id: 'asc' } });
      const financeiro = resumoFinanceiro(titles);
      const titulo = titles.find((t) => t.statusFinanceiro !== StatusFinanceiro.CANCELADO) ?? titles[0] ?? null;
      const versao = (operation: { updatedAt: Date; revisao: number }) => ({
        operacaoUpdatedAt: operation.updatedAt.toISOString(),
        operacaoRevisao: operation.revisao,
        titulos: titles.map((t) => ({ id: t.id, updatedAt: t.updatedAt.toISOString(), revisao: t.revisao })),
      });
      if (tipo === 'VENDA') {
        const venda = await tx.venda.findUniqueOrThrow({ where: { id }, include: { cliente: { select: { id: true, nome: true } } } });
        const cancelada = venda.status === 'CANCELADA';
        return {
          tipo, id, numero: venda.numeroPedido, parte: venda.cliente,
          comercial: { status: venda.status, cancelada, arquivada: await estaArquivada(tx, 'ArquivoVenda', id), cancelamentoSemRetorno: venda.cancelamentoSemRetorno, motivoCancelamento: venda.motivoCancelamento },
          financeiro: { ...financeiro, statusFinanceiro: titulo?.statusFinanceiro ?? null, tituloId: titulo?.id ?? null, valorTitulo: titulo?.valor ?? null },
          fisico: { pesoBruto: venda.pesoBruto, compraOrigemId: venda.compraOrigemId, podeRetornar: !cancelada && venda.compraOrigemId !== null },
          permissoes: { admin, cancelar: !cancelada && (admin || financeiro.recebido.isZero()), corrigir: !cancelada && (admin || financeiro.recebido.isZero()), encerrarSaldo: admin && financeiro.saldoAtivo.gt(0) && !financeiro.agrupadoEmAcordo },
          versaoEsperada: versao(venda),
        };
      }
      const compra = await tx.compra.findUniqueOrThrow({ where: { id }, include: { fornecedor: { select: { id: true, nome: true, sobrenome: true } } } });
      const cancelada = compra.status === 'CANCELADA';
      const vendasAtivas = await tx.venda.count({ where: { compraOrigemId: id, status: { not: StatusVenda.CANCELADA } } });
      const perdas = await tx.perdaEstoque.count({ where: { compraOrigemId: id, estado: 'EFETIVA' } });
      return {
        tipo, id, numero: compra.numeroFolha, parte: compra.fornecedor,
        comercial: { status: compra.status, cancelada, arquivada: await estaArquivada(tx, 'ArquivoCompra', id), cancelamentoMantemEstoque: compra.cancelamentoMantemEstoque, motivoCancelamento: compra.motivoCancelamento },
        financeiro: { ...financeiro, statusFinanceiro: titulo?.statusFinanceiro ?? null, tituloId: titulo?.id ?? null, valorTitulo: titulo?.valor ?? null },
        fisico: { pesoBruto: compra.kgBruto, vendasAtivas, perdasEfetivas: perdas, podeDevolver: !cancelada && vendasAtivas === 0 && perdas === 0 },
        permissoes: { admin, cancelar: admin && !cancelada, corrigir: admin && !cancelada, encerrarSaldo: admin && financeiro.saldoAtivo.gt(0) && !financeiro.agrupadoEmAcordo },
        versaoEsperada: versao(compra),
      };
    });
  }

  /** Baixa o saldo pendente sem criar pagamento e sem alterar caixa; a operação comercial não muda. */
  async encerrarSaldo(
    tipo: 'VENDA' | 'COMPRA',
    id: string,
    data: EncerrarSaldoDto,
    actorId: string,
    intent: CreationIntent,
  ) {
    await this.admin(actorId);
    if (!data.confirmacao) throw new BadRequestException('Confirmação explícita obrigatória.');
    const where = tipo === 'VENDA' ? { vendaId: id } : { compraId: id };
    const first = await this.prisma.transacao.findFirst({ where, orderBy: { id: 'asc' } });
    if (!first) throw new NotFoundException('Título financeiro não encontrado.');
    return withOperationalIntention(
      this.prisma,
      actorId,
      tipo === 'VENDA' ? TipoIntencaoOperacional.VENDA_BAIXAR_SALDO : TipoIntencaoOperacional.COMPRA_BAIXAR_SALDO,
      { id, motivo: data.motivo, versaoEsperada: data.versaoEsperada },
      { ...intent, contexto: 'Transacao:' + first.id },
      async (tx) => {
        await assertExpectedVersion(tx, tipo, id, data.versaoEsperada);
        const titles = await tx.transacao.findMany({ where, include: { pagamentos: true } });
        const open = titles.filter((t) => t.statusFinanceiro !== StatusFinanceiro.CANCELADO && new Prisma.Decimal(t.valorRestante ?? 0).gt(0));
        if (open.length !== 1 || open[0].id !== first.id)
          throw new ConflictException('Não há um único saldo pendente para encerrar.');
        const title = open[0];
        assertFinancialConsistency(title, somaPagamentos(title));
        await baixarSaldoTitulo(tx, title, data.motivo);
        return tx.transacao.findUniqueOrThrow({ where: { id: title.id } });
      },
      async () => ({}),
    );
  }
}
