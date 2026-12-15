import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { EstadoPerda, Prisma, TipoIntencaoOperacional } from '@prisma/client';
import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { isUUID, validateSync } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { withOperationalIntention, type CreationIntent } from '../common/utils/operational-intention';
import { assertSaleStock, assertStockTransition, originBalance, stockBalance, physicalNumber } from '../common/utils/stock-transaction';
import { getOperationalDateRange, parseOperationalDate } from '../common/utils/report-period';
import { CreatePerdaDto, ReverterPerdaDto, SearchPerdaDto } from './dto/perda.dto';

function validated<T extends object>(type: ClassConstructor<T>, value: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('Dados de perda inválidos');
  const dto = plainToInstance(type, value);
  if (validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).length) throw new BadRequestException('Dados de perda inválidos');
  return dto;
}
function identifier(id: string): string {
  if (typeof id !== 'string' || !isUUID(id.trim())) throw new BadRequestException('Identificador de perda inválido');
  return id.trim();
}
@Injectable()
export class PerdasService {
  constructor(private readonly prisma: PrismaService) {}
  private async actor(tx: Prisma.TransactionClient, id: string): Promise<void> {
    if (!id || !await tx.user.findUnique({ where: { id }, select: { id: true } })) throw new UnauthorizedException('Operador inválido');
  }
  async create(input: CreatePerdaDto, actorId: string, intent: CreationIntent) {
    const dto = validated(CreatePerdaDto, input);
    const date = parseOperationalDate(dto.dataOperacional);
    const payload = { ...dto, compraOrigemId: dto.compraOrigemId ?? null };
    return withOperationalIntention(this.prisma, actorId, TipoIntencaoOperacional.PERDA_CRIAR, payload, intent ?? { requireKey: true }, async tx => {
      await this.actor(tx, actorId);
      const origin = payload.compraOrigemId ? await tx.compra.findUnique({ where: { id: payload.compraOrigemId } }) : null;
      if (payload.compraOrigemId && !origin) throw new NotFoundException('Compra de origem não encontrada');
      if (origin?.status === 'CANCELADA') throw new BadRequestException('Compra cancelada não pode originar nova perda');
      await assertSaleStock(tx, origin, dto.pesoBruto);
      return tx.perdaEstoque.create({ data: { compraOrigemId: payload.compraOrigemId, pesoBruto: dto.pesoBruto,
        motivo: dto.motivo, justificativa: dto.justificativa, dataOperacional: date, usuarioResponsavelId: actorId } });
    }, async (_tx, result) => ({ perdaId: result.id }));
  }
  async reverter(id: string, input: ReverterPerdaDto, actorId: string, intent: CreationIntent) {
    id = identifier(id);
    const dto = validated(ReverterPerdaDto, input);
    if (!dto.versaoEsperada) throw new HttpException({ code: 'VERSAO_OBRIGATORIA', message: 'Informe a revisão da perda.' }, 428);
    const expected = dto.versaoEsperada;
    return withOperationalIntention(this.prisma, actorId, TipoIntencaoOperacional.PERDA_REVERTER,
      { id, ...dto }, intent ?? { requireKey: true }, async tx => {
        await this.actor(tx, actorId);
        const loss = await tx.perdaEstoque.findUnique({ where: { id } });
        if (!loss) throw new NotFoundException('Perda não encontrada');
        if (loss.estado !== EstadoPerda.EFETIVA || loss.revisao !== expected.operacaoRevisao || loss.updatedAt.toISOString() !== expected.operacaoUpdatedAt) {
          throw new ConflictException({ code: 'OPERACAO_DESATUALIZADA', message: 'Perda já revertida ou revisão desatualizada.' });
        }
        const global = await stockBalance(tx);
        assertStockTransition(global, global.add(loss.pesoBruto), 'global');
        if (loss.compraOrigemId) {
          const origin = await tx.compra.findUniqueOrThrow({ where: { id: loss.compraOrigemId } });
          const nominal = await originBalance(tx, origin);
          assertStockTransition(nominal, nominal.add(loss.pesoBruto), 'da origem');
        }
        const changed = await tx.perdaEstoque.updateMany({
          where: { id, estado: EstadoPerda.EFETIVA, revisao: expected.operacaoRevisao, updatedAt: new Date(expected.operacaoUpdatedAt) },
          data: { estado: EstadoPerda.REVERTIDA, reversaoId: randomUUID(), motivoReversao: dto.justificativa, revertidaPorId: actorId, revertidaEm: new Date() },
        });
        if (changed.count !== 1) throw new ConflictException('Revisão da perda desatualizada');
        return tx.perdaEstoque.findUniqueOrThrow({ where: { id } });
      }, async (_tx, result) => ({ perdaId: result.id }));
  }
  async findAll(input: SearchPerdaDto) {
    const dto = validated(SearchPerdaDto, input), page = dto.page ?? 1, pageSize = dto.pageSize ?? 20;
    const where: Prisma.PerdaEstoqueWhereInput = { dataOperacional: getOperationalDateRange(dto.dataInicio, dto.dataFim),
      compraOrigemId: dto.compraOrigemId, motivo: dto.motivo, estado: dto.estado };
    return this.prisma.$transaction(async tx => {
      const items = await tx.perdaEstoque.findMany({ where, orderBy: [{ dataOperacional: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, include: { usuarioResponsavel: { select: { id: true, nome: true, sobrenome: true } }, revertidaPor: { select: { id: true, nome: true, sobrenome: true } } } });
      const total = await tx.perdaEstoque.count({ where });
      const global = await stockBalance(tx);
      return { items, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) }, estoqueGlobalDisponivelKg: physicalNumber(global), estoqueGlobalDisponivelExatoKg: global.toString() };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
  async findOne(id: string) {
    id = identifier(id);
    return this.prisma.$transaction(async tx => {
      const loss = await tx.perdaEstoque.findUnique({ where: { id }, include: { usuarioResponsavel: { select: { id: true, nome: true, sobrenome: true } }, revertidaPor: { select: { id: true, nome: true, sobrenome: true } } } });
      if (!loss) throw new NotFoundException('Perda não encontrada');
      const global = await stockBalance(tx);
      const origin = loss.compraOrigemId ? await tx.compra.findUniqueOrThrow({ where: { id: loss.compraOrigemId } }) : null;
      const nominal = origin ? await originBalance(tx, origin) : null;
      return { ...loss, estoqueGlobalDisponivelKg: physicalNumber(global), estoqueGlobalDisponivelExatoKg: global.toString(),
        saldoNominalKg: nominal ? physicalNumber(nominal) : null, saldoNominalExatoKg: nominal?.toString() ?? null,
        disponibilidadeMaximaKg: physicalNumber(Prisma.Decimal.max(0, nominal ? Prisma.Decimal.min(global, nominal) : global)) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
}
