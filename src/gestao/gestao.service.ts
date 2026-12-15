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
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertExpectedVersion } from '../common/utils/operational-version';
import {
  withOperationalIntention,
  type CreationIntent,
} from '../common/utils/operational-intention';
import {
  TipoCadastro,
  type SituacaoCadastroDto,
  type CancelarCompraDto,
  type ConsultarAuditoriaDto,
} from './gestao.dto';
const entities = {
  CLIENTE: 'Cliente',
  FORNECEDOR: 'Fornecedor',
  FAZENDA: 'FazendaFornecedor',
} as const;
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
        for (const t of compra.transacoes) {
          if (t.substituidaPorAcordoId || t.acordoOrigemId)
            throw new ConflictException(
              'Compra vinculada a acordo financeiro.',
            );
          if (t.pagamentos.length || new Prisma.Decimal(t.valorPago ?? 0).gt(0))
            throw new ConflictException(
              'Compra possui pagamentos realizados; cancelamento não permitido.',
            );
          if (
            !new Prisma.Decimal(t.valorRestante ?? 0).eq(t.valor) ||
            t.statusFinanceiro !== StatusFinanceiro.PENDENTE
          )
            throw new ConflictException('Título financeiro inconsistente.');
        }
        if (
          await tx.venda.count({
            where: {
              compraOrigemId: id,
              status: { not: StatusVenda.CANCELADA },
            },
          })
        )
          throw new ConflictException(
            'Compra possui vendas vinculadas não canceladas.',
          );
        if (
          await tx.perdaEstoque.count({
            where: { compraOrigemId: id, estado: 'EFETIVA' },
          })
        )
          throw new ConflictException('Compra possui perdas físicas efetivas.');
        const saldo = await stockBalance(tx);
        assertStockTransition(saldo, saldo.sub(compra.kgBruto), 'global');
        const result = await tx.compra.update({
          where: { id },
          data: {
            status: StatusCompra.CANCELADA,
            canceladoEm: new Date(),
            motivoCancelamento: data.motivo,
          },
        });
        await tx.transacao.updateMany({
          where: { compraId: id },
          data: {
            statusFinanceiro: StatusFinanceiro.CANCELADO,
            valorRestante: new Prisma.Decimal(0),
            descricao: 'CANCELADA - ' + compra.numeroFolha,
          },
        });
        return result;
      },
      async () => ({}),
    );
  }
}
