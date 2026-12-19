import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { isUUID, validateSync } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import {
  originAvailability,
  originMovementTotals,
  emptyOriginMovements,
  originBalance,
  originNominalRowsSql,
  physicalAvailability,
  physicalNumber,
  stockBalance,
} from '../common/utils/stock-transaction';
import { getOperationalDateRange } from '../common/utils/report-period';
import {
  DetailCargaDto,
  DisponibilidadeEfetiva,
  DisponibilidadeNominal,
  OrdemCarga,
  SearchCargaDto,
} from './dto/cargas.dto';

function validated<T extends object>(type: ClassConstructor<T>, input: T): T {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new BadRequestException('Filtros de carga inválidos');
  const dto = plainToInstance(type, input);
  if (validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).length)
    throw new BadRequestException('Filtros de carga inválidos');
  return dto;
}
const purchaseSelect = {
  id: true,
  numeroFolha: true,
  fornecedorId: true,
  fazendaFornecedorId: true,
  fornecedor: { select: { id: true, nome: true, sobrenome: true } },
  fazendaFornecedor: {
    select: { id: true, nome: true, cidade: true, estado: true },
  },
  placa: true,
  modeloCaminhao: true,
  motoristaNome: true,
  motoristaTelefone: true,
  cargueiro: true,
  dataCompra: true,
  kgBruto: true,
  kgDescontado: true,
  kgLiquido: true,
  quantidadeFrutas: true,
  mediaFruta: true,
  tipoDesconto: true,
  descontoPercentualAplicado: true,
  descontoKgManual: true,
  descontoKgCalculado: true,
  precoKg: true,
  totalBruto: true,
  despesas: true,
  icmsOutros: true,
  valorTotal: true,
  status: true,
  observacoes: true,
  usuarioResponsavelId: true,
  usuarioResponsavelNome: true,
  revisao: true,
  updatedAt: true,
  createdAt: true,
} satisfies Prisma.CompraSelect;
const titleSelect = {
  id: true,
  compraId: true,
  vendaId: true,
  tipo: true,
  valor: true,
  valorPago: true,
  valorRestante: true,
  statusFinanceiro: true,
  substituidaPorAcordoId: true,
  acordoOrigemId: true,
  formaPagamento: true,
  vencimento: true,
  pagoEm: true,
  revisao: true,
  updatedAt: true,
  createdAt: true,
} satisfies Prisma.TransacaoSelect;
function pagination(page: number, pageSize: number, total: number) {
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}
function pageOptions(page?: number, pageSize?: number) {
  const current = page ?? 1,
    size = pageSize ?? 20;
  return {
    page: current,
    pageSize: size,
    skip: (current - 1) * size,
    take: size,
  };
}
function saleAction(
  status: string,
  availability: ReturnType<typeof physicalAvailability>,
) {
  const permitida =
    status !== 'CANCELADA' && availability.disponibilidadeMaximaKg > 0;
  return {
    permitida,
    limiteKg: permitida ? availability.disponibilidadeMaximaKg : 0,
    limiteExatoKg: permitida ? availability.disponibilidadeMaximaExataKg : '0',
    motivo:
      status === 'CANCELADA'
        ? 'COMPRA_CANCELADA'
        : permitida
          ? null
          : 'SEM_DISPONIBILIDADE_FISICA',
  };
}
function state(nominal: string) {
  const value = new Prisma.Decimal(nominal);
  return value.lt(0)
    ? DisponibilidadeNominal.NEGATIVA
    : value.isZero()
      ? DisponibilidadeNominal.ZERADA
      : DisponibilidadeNominal.POSITIVA;
}

@Injectable()
export class CargasService {
  constructor(private readonly prisma: PrismaService) {}
  async findAll(input: SearchCargaDto) {
    const dto = validated(SearchCargaDto, input),
      p = pageOptions(dto.page, dto.pageSize),
      range = getOperationalDateRange(dto.dataInicio, dto.dataFim);
    return this.prisma.$transaction(
      async (tx) => {
        const global = await stockBalance(tx),
          conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
        if (dto.fornecedorId)
          conditions.push(Prisma.sql`c."fornecedorId"=${dto.fornecedorId}`);
        if (range.gte)
          conditions.push(Prisma.sql`c."dataCompra">=${range.gte}`);
        if (range.lt) conditions.push(Prisma.sql`c."dataCompra"<${range.lt}`);
        if (dto.busca) {
          const like = '%' + dto.busca.replace(/[\\%_]/g, '\\$&') + '%';
          conditions.push(
            Prisma.sql`(c."numeroFolha" ILIKE ${like} OR c.placa ILIKE ${like} OR concat_ws(' ',f.nome,f.sobrenome) ILIKE ${like})`,
          );
        }
        if (dto.disponibilidadeNominal === DisponibilidadeNominal.POSITIVA)
          conditions.push(Prisma.sql`b.nominal>0`);
        if (dto.disponibilidadeNominal === DisponibilidadeNominal.ZERADA)
          conditions.push(Prisma.sql`b.nominal=0`);
        if (dto.disponibilidadeNominal === DisponibilidadeNominal.NEGATIVA)
          conditions.push(Prisma.sql`b.nominal<0`);
        if (dto.disponibilidadeEfetiva === DisponibilidadeEfetiva.DISPONIVEL)
          conditions.push(
            global.gt(0) ? Prisma.sql`b.nominal>0` : Prisma.sql`FALSE`,
          );
        if (dto.disponibilidadeEfetiva === DisponibilidadeEfetiva.INDISPONIVEL)
          conditions.push(
            global.gt(0) ? Prisma.sql`b.nominal<=0` : Prisma.sql`TRUE`,
          );
        const from = Prisma.sql`FROM "Compra" c JOIN (${originNominalRowsSql()}) b ON b.id=c.id LEFT JOIN "Fornecedor" f ON f.id=c."fornecedorId" WHERE ${Prisma.join(conditions, ' AND ')}`;
        const [count] = await tx.$queryRaw<{ total: bigint }[]>(
          Prisma.sql`SELECT count(*) AS total ${from}`,
        );
        const direction =
          dto.ordem === OrdemCarga.ASC ? Prisma.sql`ASC` : Prisma.sql`DESC`;
        const ids = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`SELECT c.id ${from} ORDER BY c."dataCompra" ${direction},c.id ${direction} LIMIT ${p.take} OFFSET ${p.skip}`,
        );
        const rows = ids.length
          ? await tx.compra.findMany({
              where: { id: { in: ids.map((r) => r.id) } },
              select: purchaseSelect,
            })
          : [];
        const movementTotals = await originMovementTotals(tx, ids.map(row => row.id));
        const available = await originAvailability(tx, rows),
          byId = new Map(available.map((r) => [r.id, r]));
        const items = ids.map(({ id }) => {
          const row = byId.get(id);
          if (!row)
            throw new NotFoundException('Carga não encontrada no snapshot');
          return {
            ...row,
            ...(movementTotals.get(id) ?? emptyOriginMovements),
            disponibilidadeNominal: state(row.saldoNominalExatoKg),
            disponibilidadeEfetiva:
              row.disponibilidadeMaximaKg > 0
                ? DisponibilidadeEfetiva.DISPONIVEL
                : DisponibilidadeEfetiva.INDISPONIVEL,
            novaVendaVinculada: saleAction(row.status, row),
          };
        });
        const total = Number(count.total);
        if (!Number.isSafeInteger(total))
          throw new BadRequestException(
            'Total de cargas fora do limite da API',
          );
        return {
          items,
          pagination: pagination(p.page, p.pageSize, total),
          estoqueGlobalDisponivelKg: physicalNumber(global),
          estoqueGlobalDisponivelExatoKg: global.toString(),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  async findOne(id: string, input: DetailCargaDto) {
    if (!isUUID(id))
      throw new BadRequestException('Identificador da compra inválido');
    const dto = validated(DetailCargaDto, input),
      v = pageOptions(dto.vendasPage, dto.vendasPageSize),
      l = pageOptions(dto.perdasPage, dto.perdasPageSize),
      t = pageOptions(dto.titulosPage, dto.titulosPageSize),
      p = pageOptions(dto.pagamentosPage, dto.pagamentosPageSize);
    return this.prisma.$transaction(
      async (tx) => {
        const compra = await tx.compra.findUnique({
          where: { id },
          select: purchaseSelect,
        });
        if (!compra) throw new NotFoundException('Carga não encontrada');
        const global = await stockBalance(tx),
          nominal = await originBalance(tx, compra);
        const titleWhere: Prisma.TransacaoWhereInput = {
          OR: [{ compraId: id }, { venda: { compraOrigemId: id } }],
        };
        const paymentWhere: Prisma.PagamentoTransacaoWhereInput = {
          transacao: titleWhere,
        };
        const vendasTotal = await tx.venda.count({
          where: { compraOrigemId: id },
        });
        const vendas = await tx.venda.findMany({
          where: { compraOrigemId: id },
          skip: v.skip,
          take: v.take,
          orderBy: [{ dataVenda: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            clienteId: true,
            clienteNomeSnapshot: true,
            cliente: { select: { id: true, nome: true } },
            numeroPedido: true,
            numeroRomaneio: true,
            compraOrigemNumeroFolha: true,
            dataVenda: true,
            pesoBruto: true,
            pesoDesconto: true,
            pesoLiquido: true,
            precoMelancia: true,
            valorMelancia: true,
            freteTotal: true,
            valorTotal: true,
            status: true,
            statusPagamento: true,
            transacoes: true,
            usuarioResponsavelId: true,
            usuarioResponsavelNome: true,
            revisao: true,
            updatedAt: true,
          },
        });
        const perdasTotal = await tx.perdaEstoque.count({
          where: { compraOrigemId: id },
        });
        const perdas = await tx.perdaEstoque.findMany({
          where: { compraOrigemId: id },
          skip: l.skip,
          take: l.take,
          orderBy: [{ dataOperacional: 'desc' }, { id: 'desc' }],
          include: {
            usuarioResponsavel: {
              select: { id: true, nome: true, sobrenome: true },
            },
            revertidaPor: { select: { id: true, nome: true, sobrenome: true } },
          },
        });
        const titulosTotal = await tx.transacao.count({ where: titleWhere });
        const titulos = await tx.transacao.findMany({
          where: titleWhere,
          skip: t.skip,
          take: t.take,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: titleSelect,
        });
        const pagamentosTotal = await tx.pagamentoTransacao.count({
          where: paymentWhere,
        });
        const pagamentos = await tx.pagamentoTransacao.findMany({
          where: paymentWhere,
          skip: p.skip,
          take: p.take,
          orderBy: [{ pagoEm: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            transacaoId: true,
            valor: true,
            valorRestanteApos: true,
            formaPagamento: true,
            pagoEm: true,
            vencimento: true,
            observacoes: true,
            createdAt: true,
          },
        });
        // Complete purchase OCC title set is separate from the paginated financial overview.
        const purchaseTitles = await tx.transacao.findMany({
          where: { compraId: id },
          select: { id: true, revisao: true, updatedAt: true },
          orderBy: { id: 'asc' },
          take: 101,
        });
        const versaoEsperada =
          purchaseTitles.length <= 100
            ? {
                operacaoRevisao: compra.revisao,
                operacaoUpdatedAt: compra.updatedAt.toISOString(),
                titulos: purchaseTitles.map((x) => ({
                  ...x,
                  updatedAt: x.updatedAt.toISOString(),
                })),
              }
            : null;
        const movementTotals = await originMovementTotals(tx, [id]);
        const disponibilidade = physicalAvailability(global, nominal);
        return {
          compra,
          versaoEsperada,
          estoque: {
            ...disponibilidade,
            ...(movementTotals.get(id) ?? emptyOriginMovements),
            disponibilidadeNominal: state(nominal.toString()),
          },
          novaVendaVinculada: saleAction(compra.status, disponibilidade),
          vendas: {
            items: vendas,
            pagination: pagination(v.page, v.pageSize, vendasTotal),
          },
          perdas: {
            items: perdas,
            pagination: pagination(l.page, l.pageSize, perdasTotal),
          },
          titulos: {
            items: titulos,
            pagination: pagination(t.page, t.pageSize, titulosTotal),
          },
          pagamentos: {
            items: pagamentos,
            pagination: pagination(p.page, p.pageSize, pagamentosTotal),
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
