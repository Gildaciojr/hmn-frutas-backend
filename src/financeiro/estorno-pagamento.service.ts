import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role, StatusFinanceiro, TipoTransacao } from '@prisma/client';
import {
  CHAVE_OPERACAO as UUID,
  identidadeDuravel,
  sha256,
} from '../common/utils/identidade-duravel';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertFinancialConsistency,
  financialProjection,
  paymentStatus,
  serializableTransaction,
} from './financial-state';
import type {
  ConsultarHistoricoPagamentosDto,
  EstornarPagamentosDto,
} from './dto/estorno-pagamento.dto';

const OPERACAO = 'EstornoOperacao';
const MARCA = 'EstornoPagamento';
const FUSO_NEGOCIO = '-03:00';

/** Cada pagamento só pode ser estornado uma vez: a identidade é a chave primária da marca (imutável por trigger). */
export function marcaEstornoId(pagamentoId: string): string {
  return identidadeDuravel(MARCA, 'pagamento', pagamentoId);
}

export function operacaoEstornoId(atorId: string, chave: string): string {
  return identidadeDuravel(OPERACAO, atorId, chave);
}

type Db = Pick<
  Prisma.TransactionClient,
  | 'pagamentoTransacao'
  | 'transacao'
  | 'auditoriaOperacional'
  | 'venda'
  | '$queryRaw'
>;

const incluirTitulo = {
  transacao: {
    include: {
      compra: { select: { id: true, numeroFolha: true, placa: true } },
      venda: { select: { id: true, numeroPedido: true } },
      cliente: { select: { id: true, nome: true } },
      fornecedor: { select: { id: true, nome: true, sobrenome: true } },
    },
  },
} satisfies Prisma.PagamentoTransacaoInclude;

type PagamentoCompleto = Prisma.PagamentoTransacaoGetPayload<{
  include: typeof incluirTitulo;
}>;

interface ItemPlano {
  pagamento: PagamentoCompleto;
  documento: string;
}

interface TituloPlano {
  transacaoId: string;
  itens: ItemPlano[];
  pagoAntes: Prisma.Decimal;
  pagoDepois: Prisma.Decimal;
  antes: ReturnType<typeof financialProjection>;
  depois: ReturnType<typeof financialProjection>;
}

interface Plano {
  tipo: TipoTransacao;
  contraparteId: string;
  contraparte: string;
  titulos: TituloPlano[];
}

function nomeCompleto(pessoa: { nome: string; sobrenome?: string | null }) {
  return [pessoa.nome, pessoa.sobrenome].filter(Boolean).join(' ');
}

function documento(p: PagamentoCompleto): string {
  const t = p.transacao;
  if (t.compra) return 'Folha ' + (t.compra.numeroFolha ?? '—');
  if (t.venda) return 'Pedido ' + (t.venda.numeroPedido ?? '—');
  return t.descricao ?? 'Título avulso';
}

function inicioDoDia(ymd: string): Date {
  return new Date(`${ymd}T00:00:00${FUSO_NEGOCIO}`);
}

function fimDoDia(ymd: string): Date {
  const dia = inicioDoDia(ymd);
  dia.setUTCDate(dia.getUTCDate() + 1);
  return dia;
}

function texto(valor: Prisma.Decimal | null | undefined): string {
  return new Prisma.Decimal(valor ?? 0).toFixed(2);
}

@Injectable()
export class EstornoPagamentoService {
  constructor(private readonly prisma: PrismaService) {}

  /** Autorização no servidor: somente o proprietário (ADMIN) cancela pagamentos e recebimentos. */
  async exigirProprietario(atorId: string): Promise<void> {
    const ator = await this.prisma.user.findUnique({
      where: { id: atorId },
      select: { role: true },
    });
    if (ator?.role !== Role.ADMIN)
      throw new ForbiddenException(
        'Somente o proprietário pode cancelar pagamentos e recebimentos.',
      );
  }

  // ---------------------------------------------------------------- leitura

  async historico(query: ConsultarHistoricoPagamentosDto) {
    const pagina = query.pagina ?? 1;
    const limite = query.limite ?? 30;
    // Despesas operacionais não têm fornecedor nem cliente: têm ciclo próprio e ficam fora deste histórico.
    const condicoes: Prisma.Sql[] = [
      Prisma.sql`p.valor > 0`,
      Prisma.sql`(t."fornecedorId" IS NOT NULL OR t."clienteId" IS NOT NULL)`,
    ];
    if (query.tipo)
      condicoes.push(Prisma.sql`t.tipo = ${query.tipo}::"TipoTransacao"`);
    if (query.contraparteId)
      condicoes.push(
        Prisma.sql`(t."clienteId" = ${query.contraparteId} OR t."fornecedorId" = ${query.contraparteId})`,
      );
    if (query.cargaId)
      condicoes.push(
        Prisma.sql`(t."compraId" = ${query.cargaId} OR v."compraOrigemId" = ${query.cargaId})`,
      );
    if (query.compraId)
      condicoes.push(Prisma.sql`t."compraId" = ${query.compraId}`);
    if (query.vendaId)
      condicoes.push(Prisma.sql`t."vendaId" = ${query.vendaId}`);
    if (query.transacaoId)
      condicoes.push(Prisma.sql`t.id = ${query.transacaoId}`);
    if (query.de)
      condicoes.push(Prisma.sql`p."pagoEm" >= ${inicioDoDia(query.de)}`);
    if (query.ate)
      condicoes.push(Prisma.sql`p."pagoEm" < ${fimDoDia(query.ate)}`);
    if (query.situacao === 'ATIVOS') condicoes.push(Prisma.sql`e.id IS NULL`);
    if (query.situacao === 'ESTORNADOS')
      condicoes.push(Prisma.sql`e.id IS NOT NULL`);
    const busca = query.busca?.trim();
    if (busca) {
      const padrao = `%${busca.replace(/[\\%_]/g, '\\$&')}%`;
      condicoes.push(
        Prisma.sql`(c."numeroFolha" ILIKE ${padrao} OR v."numeroPedido" ILIKE ${padrao} OR t.descricao ILIKE ${padrao} OR c.placa ILIKE ${padrao} OR cl.nome ILIKE ${padrao} OR (f.nome || ' ' || COALESCE(f.sobrenome, '')) ILIKE ${padrao} OR p.id ILIKE ${padrao})`,
      );
    }
    const base = Prisma.sql`FROM "PagamentoTransacao" p
      JOIN "Transacao" t ON t.id = p."transacaoId"
      LEFT JOIN "Compra" c ON c.id = t."compraId"
      LEFT JOIN "Venda" v ON v.id = t."vendaId"
      LEFT JOIN "Cliente" cl ON cl.id = t."clienteId"
      LEFT JOIN "Fornecedor" f ON f.id = t."fornecedorId"
      LEFT JOIN "AuditoriaOperacional" e ON e.entidade = ${MARCA} AND e."entidadeId" = p.id
      WHERE ${Prisma.join(condicoes, ' AND ')}`;
    const ids = await this.prisma.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT p.id ${base} ORDER BY p."pagoEm" DESC, p.id DESC LIMIT ${limite} OFFSET ${(pagina - 1) * limite}`,
    );
    const totais = await this.prisma.$queryRaw<
      {
        quantidade: bigint;
        ativos: Prisma.Decimal | null;
        estornados: Prisma.Decimal | null;
      }[]
    >(
      Prisma.sql`SELECT count(*) AS quantidade,
        sum(p.valor) FILTER (WHERE e.id IS NULL) AS ativos,
        sum(p.valor) FILTER (WHERE e.id IS NOT NULL) AS estornados ${base}`,
    );
    const pagamentos = await this.prisma.pagamentoTransacao.findMany({
      where: { id: { in: ids.map((linha) => linha.id) } },
      include: incluirTitulo,
      orderBy: [{ pagoEm: 'desc' }, { id: 'desc' }],
    });
    const idsPagamentos = pagamentos.map((p) => p.id);
    const [autoria, marcas] = await Promise.all([
      this.prisma.auditoriaOperacional.findMany({
        where: {
          entidade: 'PagamentoTransacao',
          acao: 'PAGAMENTO',
          entidadeId: { in: idsPagamentos },
        },
        select: { entidadeId: true, operadorNome: true, chave: true },
      }),
      this.prisma.auditoriaOperacional.findMany({
        where: { entidade: MARCA, entidadeId: { in: idsPagamentos } },
      }),
    ]);
    const total = Number(totais[0]?.quantidade ?? 0);
    return {
      pagina,
      limite,
      total,
      resumo: {
        quantidade: total,
        totalAtivo: Number(totais[0]?.ativos ?? 0),
        totalEstornado: Number(totais[0]?.estornados ?? 0),
      },
      itens: pagamentos.map((p) => {
        const origem = autoria.find((a) => a.entidadeId === p.id);
        const marca = marcas.find((m) => m.entidadeId === p.id);
        const t = p.transacao;
        const pessoa = t.cliente
          ? { id: t.cliente.id, nome: t.cliente.nome }
          : t.fornecedor
            ? { id: t.fornecedor.id, nome: nomeCompleto(t.fornecedor) }
            : null;
        return {
          id: p.id,
          tipo: t.tipo,
          valor: Number(p.valor),
          formaPagamento: p.formaPagamento,
          pagoEm: p.pagoEm,
          registradoEm: p.createdAt,
          observacoes: p.observacoes,
          operador: origem?.operadorNome ?? null,
          operacaoId: origem?.chave ?? null,
          contraparte: pessoa,
          titulo: {
            id: t.id,
            documento: documento(p),
            compraId: t.compraId,
            vendaId: t.vendaId,
            placa: t.compra?.placa ?? null,
            valor: Number(t.valor),
            valorPago: Number(t.valorPago ?? 0),
            valorRestante: Number(t.valorRestante ?? 0),
            statusFinanceiro: t.statusFinanceiro,
            negociado: Boolean(t.acordoOrigemId || t.substituidaPorAcordoId),
          },
          estorno: marca
            ? {
                em: marca.createdAt,
                motivo: marca.motivo,
                operador: marca.operadorNome,
              }
            : null,
          impedimento: marca ? null : this.impedimento(t),
        };
      }),
    };
  }

  private impedimento(t: PagamentoCompleto['transacao']): string | null {
    if (t.substituidaPorAcordoId || t.acordoOrigemId)
      return 'Este pagamento pertence a um acordo financeiro. Reverta o acordo para alterar seus pagamentos.';
    if (t.statusFinanceiro === StatusFinanceiro.CANCELADO)
      return 'O título está cancelado. Pagamentos de título cancelado não podem ser estornados.';
    return null;
  }

  // ------------------------------------------------------------ planejamento

  private async planejar(db: Db, ids: string[]): Promise<Plano> {
    const unicos = [...new Set(ids)];
    if (unicos.length !== ids.length)
      throw new BadRequestException('Há pagamento repetido na seleção.');
    const pagamentos = await db.pagamentoTransacao.findMany({
      where: { id: { in: unicos } },
      include: incluirTitulo,
    });
    if (pagamentos.length !== unicos.length)
      throw new NotFoundException('Pagamento não encontrado.');
    for (const p of pagamentos)
      if (p.valor.lte(0))
        throw new ConflictException({
          code: 'ESTORNO_DE_ESTORNO',
          message: 'Este lançamento já é um estorno e não pode ser cancelado.',
        });
    const marcas = await db.auditoriaOperacional.findMany({
      where: { entidade: MARCA, entidadeId: { in: unicos } },
      select: { entidadeId: true },
    });
    if (marcas.length)
      throw new ConflictException({
        code: 'PAGAMENTO_JA_ESTORNADO',
        message:
          'Um dos pagamentos selecionados já foi estornado. Atualize a tela para ver o estado atual.',
        pagamentosEstornados: marcas.map((m) => m.entidadeId),
      });
    const tipos = new Set(pagamentos.map((p) => p.transacao.tipo));
    const pessoas = new Set(
      pagamentos.map(
        (p) => p.transacao.clienteId ?? p.transacao.fornecedorId ?? '',
      ),
    );
    if (pessoas.has(''))
      throw new BadRequestException(
        'Este lançamento não pertence a um fornecedor nem a um cliente (por exemplo, uma despesa operacional) e não pode ser cancelado por aqui.',
      );
    if (tipos.size !== 1)
      throw new BadRequestException(
        'Cancele pagamentos ou recebimentos, nunca os dois tipos na mesma seleção.',
      );
    const primeiro = pagamentos[0];
    const tipo = primeiro.transacao.tipo;
    const nomes = new Map<string, string>();
    for (const p of pagamentos) {
      const t = p.transacao;
      const nome =
        tipo === TipoTransacao.ENTRADA
          ? t.cliente?.nome
          : t.fornecedor && nomeCompleto(t.fornecedor);
      if (nome) nomes.set(t.clienteId ?? t.fornecedorId ?? '', nome);
    }
    const pessoa =
      nomes.size === 1
        ? [...nomes.values()][0]
        : nomes.size > 1
          ? `${nomes.size} ${tipo === TipoTransacao.ENTRADA ? 'clientes' : 'fornecedores'}: ${[...nomes.values()].join(', ')}`
          : undefined;

    const porTitulo = new Map<string, PagamentoCompleto[]>();
    for (const p of pagamentos)
      porTitulo.set(p.transacaoId, [
        ...(porTitulo.get(p.transacaoId) ?? []),
        p,
      ]);
    const titulos: TituloPlano[] = [];
    for (const [transacaoId, lista] of [...porTitulo].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const t = lista[0].transacao;
      const bloqueio = this.impedimento(t);
      if (bloqueio)
        throw new ConflictException({
          code: 'ESTORNO_BLOQUEADO',
          message: `${documento(lista[0])}: ${bloqueio}`,
        });
      const soma = await db.pagamentoTransacao.aggregate({
        where: { transacaoId },
        _sum: { valor: true },
      });
      const pagoAntes = new Prisma.Decimal(soma._sum.valor ?? 0);
      const antes = assertFinancialConsistency(t, pagoAntes);
      const retirado = lista.reduce(
        (total, p) => total.add(p.valor),
        new Prisma.Decimal(0),
      );
      const pagoDepois = pagoAntes.minus(retirado);
      if (pagoDepois.lt(0))
        throw new ConflictException({
          code: 'ESTORNO_INCONSISTENTE',
          message: `${documento(lista[0])}: o estorno deixaria o valor pago negativo. Nada foi alterado.`,
        });
      titulos.push({
        transacaoId,
        itens: lista
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((pagamento) => ({ pagamento, documento: documento(pagamento) })),
        pagoAntes,
        pagoDepois,
        antes,
        depois: financialProjection(
          t.valor,
          pagoDepois,
          new Prisma.Decimal(t.valorBaixado ?? 0),
        ),
      });
    }
    if (!pessoa) throw new NotFoundException('Cadastro não encontrado.');
    return {
      tipo,
      contraparteId: [...pessoas][0],
      contraparte: pessoa,
      titulos,
    };
  }

  private resumir(plano: Plano, estornos?: Map<string, string>) {
    const itens = plano.titulos.flatMap((titulo) =>
      titulo.itens.map(({ pagamento, documento: doc }) => ({
        pagamentoId: pagamento.id,
        estornoId: estornos?.get(pagamento.id) ?? null,
        transacaoId: titulo.transacaoId,
        compraId: pagamento.transacao.compraId,
        vendaId: pagamento.transacao.vendaId,
        documento: doc,
        pessoaId:
          pagamento.transacao.clienteId ?? pagamento.transacao.fornecedorId,
        pessoaNome: pagamento.transacao.cliente
          ? pagamento.transacao.cliente.nome
          : pagamento.transacao.fornecedor
            ? nomeCompleto(pagamento.transacao.fornecedor)
            : null,
        valor: texto(pagamento.valor),
        formaPagamento: pagamento.formaPagamento,
        pagoEm: pagamento.pagoEm.toISOString(),
        pagoAntes: texto(titulo.pagoAntes),
        pagoDepois: texto(titulo.pagoDepois),
        saldoAntes: texto(titulo.antes.valorRestante),
        saldoDepois: texto(titulo.depois.valorRestante),
        saldoEncerrado: texto(
          new Prisma.Decimal(pagamento.transacao.valorBaixado ?? 0),
        ),
        statusAntes: titulo.antes.statusFinanceiro,
        statusDepois: titulo.depois.statusFinanceiro,
      })),
    );
    const total = plano.titulos
      .flatMap((titulo) => titulo.itens)
      .reduce(
        (soma, { pagamento }) => soma.add(pagamento.valor),
        new Prisma.Decimal(0),
      );
    return {
      tipo: plano.tipo,
      contraparteId: plano.contraparteId,
      contraparte: plano.contraparte,
      total: total.toFixed(2),
      itens,
    };
  }

  /** Prévia sem gravação: os mesmos números que o estorno aplicaria. */
  async simular(ids: string[], atorId: string) {
    await this.exigirProprietario(atorId);
    return this.resumir(await this.planejar(this.prisma, ids));
  }

  // ----------------------------------------------------------------- escrita

  async estornar(
    data: EstornarPagamentosDto,
    ator: { id: string; nome: string },
    chaveRecebida: string | undefined,
  ): Promise<{ operacao: Prisma.JsonObject; repetida: boolean }> {
    if (!chaveRecebida)
      throw new HttpException(
        {
          code: 'INTENCAO_OBRIGATORIA',
          message:
            'Atualize a aplicação e envie Idempotency-Key para este cancelamento.',
        },
        428,
      );
    if (!UUID.test(chaveRecebida))
      throw new BadRequestException('Idempotency-Key deve ser UUID');
    if (data.confirmacao !== true)
      throw new BadRequestException('Confirme o cancelamento do pagamento.');
    await this.exigirProprietario(ator.id);

    const chave = chaveRecebida.toLowerCase();
    const id = operacaoEstornoId(ator.id, chave);
    const motivo = data.motivo.trim();
    const impressao = sha256(
      JSON.stringify({ versao: 1, ids: [...data.pagamentoIds].sort(), motivo }),
    );
    try {
      return await serializableTransaction(this.prisma, async (tx) => {
        const anterior = await this.localizar(tx, id, impressao);
        if (anterior) return { operacao: anterior, repetida: true };
        // Ordem fixa de bloqueio: operadores concorrentes não se bloqueiam em círculo.
        const donos = await tx.pagamentoTransacao.findMany({
          where: { id: { in: data.pagamentoIds } },
          select: { transacaoId: true },
        });
        const titulosIds = [...new Set(donos.map((d) => d.transacaoId))].sort();
        if (titulosIds.length)
          await tx.$queryRaw(
            Prisma.sql`SELECT id FROM "Transacao" WHERE id IN (${Prisma.join(titulosIds)}) ORDER BY id FOR UPDATE`,
          );
        const plano = await this.planejar(tx, data.pagamentoIds);
        const agora = new Date();
        const estornos = new Map<string, string>();
        const vendas = new Set<string>();
        for (const titulo of plano.titulos) {
          const t = titulo.itens[0].pagamento.transacao;
          let pago = titulo.pagoAntes;
          const baixado = new Prisma.Decimal(t.valorBaixado ?? 0);
          for (const { pagamento, documento: doc } of titulo.itens) {
            pago = pago.minus(pagamento.valor);
            const estorno = await tx.pagamentoTransacao.create({
              data: {
                transacaoId: titulo.transacaoId,
                clienteId: t.clienteId,
                fornecedorId: t.fornecedorId,
                valor: pagamento.valor.neg(),
                valorRestanteApos: financialProjection(t.valor, pago, baixado)
                  .valorRestante,
                formaPagamento: pagamento.formaPagamento,
                pagoEm: agora,
                vencimento: pagamento.vencimento,
                observacoes: `[ESTORNO] ${motivo} (pagamento ${pagamento.id}; ${doc})`,
              },
            });
            estornos.set(pagamento.id, estorno.id);
            await tx.auditoriaOperacional.create({
              data: {
                id: marcaEstornoId(pagamento.id),
                atorId: ator.id,
                operadorNome: ator.nome,
                entidade: MARCA,
                entidadeId: pagamento.id,
                acao: 'ESTORNAR',
                motivo,
                chave,
                antes: {
                  valor: texto(pagamento.valor),
                  formaPagamento: pagamento.formaPagamento,
                  pagoEm: pagamento.pagoEm.toISOString(),
                  transacaoId: titulo.transacaoId,
                },
                depois: {
                  estornoId: estorno.id,
                  valorEstornado: texto(pagamento.valor),
                  operacao: chave,
                  transacaoId: titulo.transacaoId,
                },
              },
            });
          }
          // O último lançamento vigente passa a ser o mais recente que não foi estornado.
          const vigentes = await tx.pagamentoTransacao.findMany({
            where: { transacaoId: titulo.transacaoId, valor: { gt: 0 } },
            orderBy: [{ pagoEm: 'desc' }, { id: 'desc' }],
          });
          const estornados = await tx.auditoriaOperacional.findMany({
            where: {
              entidade: MARCA,
              entidadeId: { in: vigentes.map((v) => v.id) },
            },
            select: { entidadeId: true },
          });
          const fora = new Set(estornados.map((m) => m.entidadeId));
          const ultimo = vigentes.find((v) => !fora.has(v.id));
          const historico = [
            '[PAGAMENTO ESTORNADO]',
            `Valor: R$ ${titulo.pagoAntes.minus(titulo.pagoDepois).toFixed(2)}`,
            `Motivo: ${motivo}`,
            `Data: ${agora.toISOString()}`,
          ].join('\n');
          await tx.transacao.update({
            where: { id: titulo.transacaoId },
            data: {
              ...titulo.depois,
              pagoEm: ultimo?.pagoEm ?? null,
              formaPagamento: ultimo?.formaPagamento ?? null,
              observacoes: [t.observacoes, historico]
                .filter(Boolean)
                .join('\n'),
            },
          });
          if (t.vendaId) vendas.add(t.vendaId);
        }
        for (const vendaId of vendas) {
          const relacionados = await tx.transacao.findMany({
            where: {
              vendaId,
              tipo: TipoTransacao.ENTRADA,
              statusFinanceiro: { not: StatusFinanceiro.CANCELADO },
            },
            include: { pagamentos: true },
          });
          for (const titulo of relacionados)
            assertFinancialConsistency(
              titulo,
              titulo.pagamentos.reduce(
                (soma, evento) => soma.add(evento.valor),
                new Prisma.Decimal(0),
              ),
            );
          const total = relacionados.reduce(
            (soma, titulo) => soma.add(titulo.valor),
            new Prisma.Decimal(0),
          );
          const recebido = relacionados.reduce(
            (soma, titulo) => soma.add(titulo.valorPago ?? 0),
            new Prisma.Decimal(0),
          );
          await tx.venda.update({
            where: { id: vendaId },
            data: {
              statusPagamento: paymentStatus(
                financialProjection(total, recebido).statusFinanceiro,
              ),
            },
          });
        }
        const resumo = this.resumir(plano, estornos);
        const operacao: Prisma.JsonObject = {
          id: chave,
          motivo,
          efetuadoEm: agora.toISOString(),
          ...resumo,
        };
        await tx.auditoriaOperacional.create({
          data: {
            id,
            atorId: ator.id,
            operadorNome: ator.nome,
            entidade: OPERACAO,
            entidadeId: plano.contraparteId,
            acao: 'ESTORNAR',
            motivo,
            chave,
            antes: {
              titulos: plano.titulos.map((titulo) => ({
                transacaoId: titulo.transacaoId,
                valorPago: texto(titulo.pagoAntes),
                valorRestante: texto(titulo.antes.valorRestante),
                statusFinanceiro: titulo.antes.statusFinanceiro,
              })),
            },
            depois: {
              impressao,
              operacao,
              titulos: plano.titulos.map((titulo) => ({
                transacaoId: titulo.transacaoId,
                valorPago: texto(titulo.pagoDepois),
                valorRestante: texto(titulo.depois.valorRestante),
                statusFinanceiro: titulo.depois.statusFinanceiro,
              })),
            },
          },
        });
        return { operacao, repetida: false };
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Outra requisição gravou primeiro: a mesma chave devolve o resultado dela; outra chave já encontrou o pagamento estornado.
        const vencedora = await this.localizar(this.prisma, id, impressao);
        if (vencedora) return { operacao: vencedora, repetida: true };
        throw new ConflictException({
          code: 'PAGAMENTO_JA_ESTORNADO',
          message:
            'Um dos pagamentos selecionados já foi estornado por outra operação. Atualize a tela.',
        });
      }
      throw error;
    }
  }

  /** Conferência de resultado desconhecido: somente leitura. */
  async consultar(chave: string, atorId: string) {
    if (!UUID.test(chave))
      throw new BadRequestException('Identificação inválida');
    await this.exigirProprietario(atorId);
    const operacao = await this.localizar(
      this.prisma,
      operacaoEstornoId(atorId, chave),
    );
    return { registrada: operacao !== null, operacao };
  }

  private async localizar(
    db: Pick<Prisma.TransactionClient, 'auditoriaOperacional'>,
    id: string,
    impressao?: string,
  ): Promise<Prisma.JsonObject | null> {
    const linha = await db.auditoriaOperacional.findUnique({ where: { id } });
    if (!linha) return null;
    const registro = linha.depois;
    const corpo =
      registro && typeof registro === 'object' && !Array.isArray(registro)
        ? registro
        : null;
    const resultado = corpo?.operacao;
    if (
      !corpo ||
      !resultado ||
      typeof resultado !== 'object' ||
      Array.isArray(resultado)
    )
      throw new ConflictException('Registro da operação indisponível');
    if (impressao !== undefined && corpo.impressao !== impressao)
      throw new ConflictException({
        code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
        message:
          'Este cancelamento já foi registrado com outros dados. Consulte o resultado anterior.',
      });
    return resultado;
  }
}
