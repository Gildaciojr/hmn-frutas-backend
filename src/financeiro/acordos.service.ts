import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EstadoAcordoFinanceiro,
  Prisma,
  StatusFinanceiro,
  StatusPagamento,
  StatusVenda,
  TipoIntencaoOperacional,
  TipoTransacao,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  withOperationalIntention,
  type CreationIntent,
} from '../common/utils/operational-intention';
import { parseOperationalDate } from '../common/utils/report-period';
import {
  assertFinancialConsistency,
  financialProjection,
  openFinancialStatuses,
  paymentStatus,
} from './financial-state';
import { FinanceiroService } from './financeiro.service';
import type {
  CriarAcordoDto,
  PagarAcordoDto,
  ReverterAcordoDto,
} from './dto/acordo-financeiro.dto';

const operacao = {
  compra: { select: { id: true, numeroFolha: true, dataCompra: true } },
  venda: {
    select: {
      id: true,
      numeroPedido: true,
      numeroRomaneio: true,
      dataVenda: true,
    },
  },
} satisfies Prisma.TransacaoInclude;

const include = {
  titulo: { include: { pagamentos: { orderBy: { pagoEm: 'desc' as const } } } },
  titulos: { include: { transacao: { include: operacao } } },
} satisfies Prisma.AcordoFinanceiroInclude;

type Acordo = Prisma.AcordoFinanceiroGetPayload<{ include: typeof include }>;

@Injectable()
export class AcordosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly financeiro: FinanceiroService,
  ) {}

  async listar(tipo?: TipoTransacao, contraparteId?: string) {
    const acordos = await this.prisma.acordoFinanceiro.findMany({
      where: { tipo, contraparteId },
      include,
      orderBy: { createdAt: 'desc' },
    });
    return this.comContraparte(acordos);
  }

  async obter(id: string) {
    const acordo = await this.prisma.acordoFinanceiro.findUnique({
      where: { id },
      include,
    });
    if (!acordo) throw new NotFoundException('Acordo não encontrado');
    const [completo] = await this.comContraparte([acordo]);
    return completo;
  }

  /** Títulos abertos de uma única pessoa que ainda podem ser negociados. */
  elegiveis(tipo: TipoTransacao, contraparteId: string) {
    return this.prisma.transacao.findMany({
      where: {
        tipo,
        ...(tipo === TipoTransacao.ENTRADA
          ? { clienteId: contraparteId }
          : { fornecedorId: contraparteId }),
        acordoOrigemId: null,
        substituidaPorAcordoId: null,
        statusFinanceiro: { in: openFinancialStatuses },
        valorRestante: { gt: 0 },
        AND: [
          {
            OR: [
              { compraId: null },
              { compra: { status: { not: 'CANCELADA' } } },
            ],
          },
          {
            OR: [
              { vendaId: null },
              { venda: { status: { not: 'CANCELADA' } } },
            ],
          },
        ],
      },
      include: operacao,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
  }

  async criar(
    data: CriarAcordoDto,
    actor: { id: string; nome: string },
    intent: CreationIntent,
  ) {
    if (data.confirmacao !== true || !data.motivo.trim())
      throw new BadRequestException('Confirme o acordo e informe o motivo');
    const ids = data.titulos.map((t) => t.id).sort();
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('Títulos duplicados');
    return withOperationalIntention(
      this.prisma,
      actor.id,
      TipoIntencaoOperacional.ACORDO_CRIAR,
      data,
      intent,
      async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Transacao" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`,
        );
        const titles = await tx.transacao.findMany({
          where: { id: { in: ids } },
          include: { pagamentos: true, compra: true, venda: true },
        });
        if (titles.length !== ids.length)
          throw new NotFoundException('Título selecionado não encontrado');
        let saldo = new Prisma.Decimal(0);
        let original = new Prisma.Decimal(0);
        let anteriores = new Prisma.Decimal(0);
        for (const title of titles) {
          const expected = data.titulos.find((t) => t.id === title.id);
          if (
            !expected ||
            expected.revisao !== title.revisao ||
            expected.updatedAt !== title.updatedAt.toISOString()
          )
            throw new ConflictException({
              code: 'OPERACAO_DESATUALIZADA',
              message:
                'Os títulos mudaram. Consulte os saldos e revise o acordo.',
            });
          if (title.substituidaPorAcordoId || title.acordoOrigemId)
            throw new ConflictException(
              'Título já negociado; consulte o acordo existente',
            );
          if (
            title.tipo !== data.tipo ||
            (data.tipo === TipoTransacao.ENTRADA
              ? title.clienteId
              : title.fornecedorId) !== data.contraparteId
          )
            throw new BadRequestException(
              'Selecione títulos de uma única pessoa e direção financeira',
            );
          if (
            !openFinancialStatuses.includes(title.statusFinanceiro) ||
            !new Prisma.Decimal(title.valorRestante ?? 0).gt(0) ||
            title.compra?.status === 'CANCELADA' ||
            title.venda?.status === 'CANCELADA'
          )
            throw new ConflictException(
              'O acordo exige títulos abertos e operações não canceladas',
            );
          assertFinancialConsistency(
            title,
            title.pagamentos.reduce(
              (sum, p) => sum.add(p.valor),
              new Prisma.Decimal(0),
            ),
          );
          saldo = saldo.add(title.valorRestante ?? 0);
          original = original.add(title.valor);
          anteriores = anteriores.add(title.valorPago ?? 0);
        }
        const agreed = new Prisma.Decimal(data.valorAcordado);
        if (
          !agreed.isFinite() ||
          agreed.lt(0) ||
          agreed.gt('9999999999.99') ||
          !agreed.eq(agreed.toDecimalPlaces(2))
        )
          throw new BadRequestException('Valor acordado inválido');
        if (agreed.eq(saldo))
          throw new BadRequestException(
            'Informe um desconto ou acréscimo explícito',
          );
        const acordo = await tx.acordoFinanceiro.create({
          data: {
            tipo: data.tipo,
            contraparteId: data.contraparteId,
            saldoOriginal: saldo,
            valorOriginal: original,
            pagamentosAnteriores: anteriores,
            desconto: Prisma.Decimal.max(saldo.sub(agreed), 0),
            acrescimo: Prisma.Decimal.max(agreed.sub(saldo), 0),
            valorAcordado: agreed,
            motivo: data.motivo.trim(),
            atorId: actor.id,
            operadorNome: actor.nome,
          },
        });
        // Desconto integral extingue a obrigação: sem título e sem pagamento.
        if (agreed.gt(0))
          await tx.transacao.create({
            data: {
              acordoOrigemId: acordo.id,
              tipo: data.tipo,
              clienteId:
                data.tipo === TipoTransacao.ENTRADA ? data.contraparteId : null,
              fornecedorId:
                data.tipo === TipoTransacao.SAIDA ? data.contraparteId : null,
              valor: agreed,
              valorPago: 0,
              valorRestante: agreed,
              statusFinanceiro: StatusFinanceiro.PENDENTE,
              vencimento: data.vencimento
                ? parseOperationalDate(data.vencimento)
                : null,
              referencia: 'ACORDO:' + acordo.id,
              descricao: 'Acordo consolidado ' + acordo.id.slice(0, 8),
              observacoes:
                'Acordo confirmado não representa pagamento. ' +
                data.motivo.trim(),
            },
          });
        for (const title of titles) {
          await tx.acordoTitulo.create({
            data: {
              acordoId: acordo.id,
              transacaoId: title.id,
              valorOriginal: title.valor,
              pagoAnterior: title.valorPago ?? 0,
              saldoAnterior: title.valorRestante ?? 0,
              revisaoOriginal: title.revisao,
            },
          });
          await tx.transacao.update({
            where: { id: title.id },
            data: { substituidaPorAcordoId: acordo.id },
          });
        }
        if (agreed.isZero()) await this.quitarVendas(tx, acordo.id);
        return tx.acordoFinanceiro.findUniqueOrThrow({
          where: { id: acordo.id },
          include,
        });
      },
      (_tx, result) => Promise.resolve({ acordoId: result.id }),
    );
  }

  async pagar(
    id: string,
    data: PagarAcordoDto,
    actorId: string,
    intent: CreationIntent,
  ) {
    if (!data.confirmacao)
      throw new BadRequestException('Confirme o pagamento real');
    return withOperationalIntention(
      this.prisma,
      actorId,
      TipoIntencaoOperacional.ACORDO_PAGAR,
      { id, ...data },
      intent,
      async (tx) => {
        const acordo = await this.bloquear(tx, id, data.revisao);
        const title = await tx.transacao.findUnique({
          where: { acordoOrigemId: acordo.id },
        });
        if (!title)
          throw new ConflictException(
            'Obrigação extinta por ajuste comercial; não há valor a pagar.',
          );
        const result = await this.financeiro.applyPayment(
          tx,
          title,
          data,
          true,
        );
        if (result.statusFinanceiro === StatusFinanceiro.PAGO)
          await this.quitarVendas(tx, id);
        await tx.acordoFinanceiro.update({
          where: { id },
          data: { revisao: { increment: 1 } },
        });
        return result;
      },
      (_tx, result) =>
        Promise.resolve({
          acordoId: id,
          pagamentoAcordoId: result.pagamentoRegistrado.id,
        }),
    );
  }

  async reverter(
    id: string,
    data: ReverterAcordoDto,
    actorId: string,
    intent: CreationIntent,
  ) {
    if (!data.confirmacao || !data.motivo.trim())
      throw new BadRequestException('Confirme a reversão e informe o motivo');
    return withOperationalIntention(
      this.prisma,
      actorId,
      TipoIntencaoOperacional.ACORDO_REVERTER,
      { id, ...data },
      intent,
      async (tx) => {
        await this.bloquear(tx, id, data.revisao);
        const title = await tx.transacao.findUnique({
          where: { acordoOrigemId: id },
          include: { pagamentos: true },
        });
        if (
          title &&
          (title.pagamentos.length ||
            new Prisma.Decimal(title.valorPago ?? 0).gt(0))
        )
          throw new ConflictException(
            'Há pagamentos reais no acordo. A reversão não pode desfazê-los; é necessário tratamento financeiro explícito.',
          );
        if (title)
          await tx.transacao.update({
            where: { id: title.id },
            data: { statusFinanceiro: StatusFinanceiro.CANCELADO },
          });
        else await this.restaurarVendas(tx, id);
        await tx.transacao.updateMany({
          where: { substituidaPorAcordoId: id },
          data: { substituidaPorAcordoId: null },
        });
        return tx.acordoFinanceiro.update({
          where: { id },
          data: {
            estado: EstadoAcordoFinanceiro.REVERTIDO,
            revertidoEm: new Date(),
            revertidoPorId: actorId,
            motivoReversao: data.motivo.trim(),
            revisao: { increment: 1 },
          },
          include,
        });
      },
      (_tx, result) => Promise.resolve({ acordoId: result.id }),
    );
  }

  /** A venda coberta fica paga somente quando a obrigação consolidada zera. */
  private async quitarVendas(tx: Prisma.TransactionClient, acordoId: string) {
    await tx.venda.updateMany({
      where: {
        status: { not: StatusVenda.CANCELADA },
        statusPagamento: { not: StatusPagamento.PAGO },
        transacoes: { some: { substituidaPorAcordoId: acordoId } },
      },
      data: { statusPagamento: StatusPagamento.PAGO },
    });
  }

  private async restaurarVendas(
    tx: Prisma.TransactionClient,
    acordoId: string,
  ) {
    const titles = await tx.transacao.findMany({
      where: { substituidaPorAcordoId: acordoId, vendaId: { not: null } },
      select: { vendaId: true, valor: true, valorPago: true },
    });
    for (const title of titles) {
      if (!title.vendaId) continue;
      const projection = financialProjection(
        title.valor,
        new Prisma.Decimal(title.valorPago ?? 0),
      );
      await tx.venda.update({
        where: { id: title.vendaId },
        data: {
          statusPagamento: paymentStatus(projection.statusFinanceiro),
        },
      });
    }
  }

  private async comContraparte(acordos: Acordo[]) {
    const ids = acordos.map((a) => a.contraparteId);
    const [clientes, fornecedores] = await Promise.all([
      this.prisma.cliente.findMany({
        where: { id: { in: ids } },
        select: { id: true, nome: true },
      }),
      this.prisma.fornecedor.findMany({
        where: { id: { in: ids } },
        select: { id: true, nome: true, sobrenome: true },
      }),
    ]);
    const nomes = new Map([
      ...clientes.map((p) => [p.id, p.nome] as const),
      ...fornecedores.map(
        (p) => [p.id, [p.nome, p.sobrenome].filter(Boolean).join(' ')] as const,
      ),
    ]);
    return acordos.map((acordo) => ({
      ...acordo,
      contraparteNome: nomes.get(acordo.contraparteId) ?? '',
    }));
  }

  private async bloquear(
    tx: Prisma.TransactionClient,
    id: string,
    revisao: number,
  ) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "AcordoFinanceiro" WHERE id=${id} FOR UPDATE`,
    );
    const acordo = await tx.acordoFinanceiro.findUnique({ where: { id } });
    if (!acordo) throw new NotFoundException('Acordo não encontrado');
    if (
      acordo.estado !== EstadoAcordoFinanceiro.ATIVO ||
      acordo.revisao !== revisao
    )
      throw new ConflictException({
        code: 'OPERACAO_DESATUALIZADA',
        message: 'Acordo alterado ou revertido. Consulte o estado atual.',
      });
    return acordo;
  }
}
