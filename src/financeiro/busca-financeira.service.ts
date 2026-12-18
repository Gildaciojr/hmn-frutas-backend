import { Injectable } from '@nestjs/common';
import {
  Prisma,
  StatusCompra,
  StatusFinanceiro,
  StatusVenda,
  TipoTransacao,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  getBusinessTodayYmd,
  getOperationalDateRange,
  parseOperationalDate,
} from '../common/utils/report-period';
import { isOverdue, openFinancialStatuses } from './financial-state';
import type {
  ConsultarContrapartesDto,
  ConsultarTitulosDto,
  SituacaoTitulo,
} from './dto/pagamentos-selecionados.dto';

const ACENTOS = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const SEM_ACENTOS = 'aaaaaeeeeiiiiooooouuuucn';

const semAcento = (coluna: Prisma.Sql) =>
  Prisma.sql`translate(lower(coalesce(${coluna},'')),${ACENTOS},${SEM_ACENTOS})`;

export function termosDaBusca(busca: string | undefined): string[] {
  return (busca ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
}

export function padraoContem(texto: string): string {
  return '%' + texto.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

const texto = (valor: Prisma.Decimal | null) =>
  new Prisma.Decimal(valor ?? 0).toFixed(2);

const paginar = (pagina: number, porPagina: number, total: number) => ({
  pagina,
  porPagina,
  total,
  paginas: Math.max(Math.ceil(total / porPagina), 1),
});

/** Leitura paginada no banco para localizar pessoas e cargas em todo o histórico. */
@Injectable()
export class BuscaFinanceiraService {
  constructor(private readonly prisma: PrismaService) {}

  private origem(): Prisma.Sql {
    return Prisma.sql`FROM "Transacao" t
      LEFT JOIN "Compra" c ON c.id=t."compraId"
      LEFT JOIN "Venda" v ON v.id=t."vendaId"
      LEFT JOIN "Compra" o ON o.id=v."compraOrigemId"
      LEFT JOIN "Fornecedor" f ON f.id=t."fornecedorId"
      LEFT JOIN "FazendaFornecedor" z ON z.id=c."fazendaFornecedorId"
      LEFT JOIN "Cliente" k ON k.id=t."clienteId"`;
  }

  /** Todas as palavras precisam casar, cada uma em qualquer campo do título. */
  private filtroBusca(busca: string | undefined): Prisma.Sql {
    const campos = semAcento(
      Prisma.sql`concat_ws(' ',f.nome,f.sobrenome,k.nome,k."nomeFantasia",k."razaoSocial",z.nome,c."numeroFolha",v."numeroPedido",v."numeroRomaneio",v."compraOrigemNumeroFolha",o."numeroFolha",c."motoristaNome",v."motoristaNome",v."clienteNomeSnapshot",t.descricao)`,
    );
    const partes = termosDaBusca(busca).map((termo) => {
      const alternativas = [Prisma.sql`${campos} LIKE ${padraoContem(termo)}`];
      const placa = termo.replace(/[^a-z0-9]/g, '').toUpperCase();
      if (placa.length >= 3)
        alternativas.push(
          Prisma.sql`regexp_replace(upper(coalesce(c.placa,v.placa,'')),'[^A-Z0-9]','','g') LIKE ${padraoContem(placa)}`,
        );
      const data = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(termo);
      if (data) {
        const formato = data[3] ? 'DD/MM/YYYY' : 'DD/MM';
        const valor = [data[1].padStart(2, '0'), data[2].padStart(2, '0')]
          .concat(data[3] ? [data[3]] : [])
          .join('/');
        alternativas.push(
          Prisma.sql`to_char(coalesce(c."dataCompra",v."dataVenda"),${formato})=${valor}`,
        );
      }
      return Prisma.sql`(${Prisma.join(alternativas, ' OR ')})`;
    });
    return partes.length ? Prisma.join(partes, ' AND ') : Prisma.sql`TRUE`;
  }

  private filtroSituacao(situacao: SituacaoTitulo): Prisma.Sql {
    const aberto = Prisma.sql`t."statusFinanceiro" IN ('PENDENTE','PARCIAL') AND t."valorRestante">0 AND t."substituidaPorAcordoId" IS NULL`;
    switch (situacao) {
      case 'ABERTOS':
        return aberto;
      case 'PENDENTES':
        return Prisma.sql`${aberto} AND t."statusFinanceiro"='PENDENTE'`;
      case 'PARCIAIS':
        return Prisma.sql`${aberto} AND t."statusFinanceiro"='PARCIAL'`;
      case 'VENCIDOS':
        return Prisma.sql`${aberto} AND t.vencimento<${parseOperationalDate(getBusinessTodayYmd())}`;
      case 'QUITADOS':
        return Prisma.sql`t."statusFinanceiro"='PAGO'`;
      case 'TODOS':
        return Prisma.sql`TRUE`;
    }
  }

  async titulos(query: ConsultarTitulosDto) {
    const pagina = query.pagina ?? 1;
    const porPagina = query.porPagina ?? 20;
    const pessoa =
      query.tipo === TipoTransacao.ENTRADA
        ? Prisma.sql`t."clienteId"`
        : Prisma.sql`t."fornecedorId"`;
    const periodo = getOperationalDateRange(query.inicio, query.fim);
    const dataOperacao = Prisma.sql`coalesce(c."dataCompra",v."dataVenda",t."createdAt")`;
    const condicoes = [
      Prisma.sql`t.tipo=${query.tipo}::"TipoTransacao"`,
      // Na busca geral, título sem pessoa só aparece quando é de venda (cliente ainda não vinculado).
      query.contraparteId
        ? Prisma.sql`${pessoa}=${query.contraparteId}`
        : Prisma.sql`(${pessoa} IS NOT NULL OR t."vendaId" IS NOT NULL)`,
      this.filtroSituacao(query.situacao ?? 'ABERTOS'),
      this.filtroBusca(query.busca),
    ];
    if (periodo.gte)
      condicoes.push(Prisma.sql`${dataOperacao}>=${periodo.gte}`);
    if (periodo.lt) condicoes.push(Prisma.sql`${dataOperacao}<${periodo.lt}`);
    const where = Prisma.join(condicoes, ' AND ');
    const direcao =
      query.ordem === 'ANTIGAS' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const [linhas, contagem, resumo] = await Promise.all([
      this.prisma.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT t.id ${this.origem()} WHERE ${where} ORDER BY ${dataOperacao} ${direcao}, t."createdAt" ${direcao}, t.id LIMIT ${porPagina} OFFSET ${(pagina - 1) * porPagina}`,
      ),
      this.prisma.$queryRaw<{ total: number }[]>(
        Prisma.sql`SELECT count(*)::int AS total ${this.origem()} WHERE ${where}`,
      ),
      query.contraparteId
        ? this.resumo(query.tipo, query.contraparteId)
        : Promise.resolve(null),
    ]);
    const ids = linhas.map((linha) => linha.id);
    const registros = ids.length
      ? await this.prisma.transacao.findMany({
          where: { id: { in: ids } },
          include: {
            cliente: true,
            fornecedor: true,
            compra: { include: { fazendaFornecedor: true } },
            venda: true,
          },
        })
      : [];
    return {
      titulos: ids.flatMap((id) => {
        const titulo = registros.find((registro) => registro.id === id);
        if (!titulo) return [];
        const aberto =
          openFinancialStatuses.includes(titulo.statusFinanceiro) &&
          new Prisma.Decimal(titulo.valorRestante ?? 0).gt(0);
        return [{ ...titulo, vencido: aberto && isOverdue(titulo.vencimento) }];
      }),
      paginacao: paginar(pagina, porPagina, contagem[0]?.total ?? 0),
      resumo,
    };
  }

  /** Mesmo escopo do histórico financeiro existente da pessoa, somado no banco. */
  private async resumo(tipo: TipoTransacao, contraparteId: string) {
    const pessoa =
      tipo === TipoTransacao.ENTRADA
        ? { clienteId: contraparteId }
        : { fornecedorId: contraparteId };
    const aberto: Prisma.TransacaoWhereInput = {
      ...pessoa,
      tipo,
      statusFinanceiro: { in: openFinancialStatuses },
      valorRestante: { gt: 0 },
      substituidaPorAcordoId: null,
    };
    const [operacoes, pagos, saldo, parciais, vencido] = await Promise.all([
      tipo === TipoTransacao.ENTRADA
        ? this.prisma.venda.aggregate({
            where: {
              clienteId: contraparteId,
              status: { not: StatusVenda.CANCELADA },
            },
            _sum: { valorTotal: true },
            _count: { _all: true },
          })
        : this.prisma.compra.aggregate({
            where: {
              fornecedorId: contraparteId,
              status: { not: StatusCompra.CANCELADA },
            },
            _sum: { valorTotal: true },
            _count: { _all: true },
          }),
      this.prisma.pagamentoTransacao.aggregate({
        where: { transacao: { ...pessoa, tipo } },
        _sum: { valor: true },
      }),
      this.prisma.transacao.aggregate({
        where: aberto,
        _sum: { valorRestante: true },
        _count: { _all: true },
      }),
      this.prisma.transacao.count({
        where: { ...aberto, statusFinanceiro: StatusFinanceiro.PARCIAL },
      }),
      this.prisma.transacao.aggregate({
        where: {
          ...aberto,
          vencimento: { lt: parseOperationalDate(getBusinessTodayYmd()) },
        },
        _sum: { valorRestante: true },
      }),
    ]);
    return {
      totalOperacoes: texto(operacoes._sum.valorTotal),
      quantidadeOperacoes: operacoes._count._all,
      totalPago: texto(pagos._sum.valor),
      saldoPendente: texto(saldo._sum.valorRestante),
      quantidadeAbertos: saldo._count._all,
      quantidadeParciais: parciais,
      totalVencido: texto(vencido._sum.valorRestante),
    };
  }

  async contrapartes(query: ConsultarContrapartesDto) {
    const entrada = query.tipo === TipoTransacao.ENTRADA;
    const pagina = query.pagina ?? 1;
    const porPagina = 20;
    const fazendas = Prisma.sql`(SELECT string_agg(z.nome,', ' ORDER BY z.nome) FROM "FazendaFornecedor" z WHERE z."fornecedorId"=p.id)`;
    const tabela = entrada ? Prisma.sql`"Cliente"` : Prisma.sql`"Fornecedor"`;
    const ligacao = entrada
      ? Prisma.sql`t."clienteId"`
      : Prisma.sql`t."fornecedorId"`;
    const nome = entrada
      ? Prisma.sql`p.nome`
      : Prisma.sql`concat_ws(' ',p.nome,p.sobrenome)`;
    const complemento = entrada ? Prisma.sql`p."nomeFantasia"` : fazendas;
    const campos = semAcento(
      entrada
        ? Prisma.sql`concat_ws(' ',p.nome,p."nomeFantasia",p."razaoSocial",p."proprietarioNome",p.telefone)`
        : Prisma.sql`concat_ws(' ',p.nome,p.sobrenome,p.telefone,${fazendas})`,
    );
    const filtros = termosDaBusca(query.busca).map(
      (termo) => Prisma.sql`${campos} LIKE ${padraoContem(termo)}`,
    );
    const where = filtros.length
      ? Prisma.join(filtros, ' AND ')
      : Prisma.sql`TRUE`;
    const linhas = await this.prisma.$queryRaw<
      {
        id: string;
        nome: string;
        complemento: string | null;
        ativo: boolean;
        abertos: number;
        saldo: Prisma.Decimal;
        total: number;
      }[]
    >(Prisma.sql`SELECT p.id, ${nome} AS nome, ${complemento} AS complemento, p.ativo,
        coalesce(s.abertos,0)::int AS abertos, coalesce(s.saldo,0) AS saldo, (count(*) OVER())::int AS total
      FROM ${tabela} p LEFT JOIN (
        SELECT ${ligacao} AS pessoa, count(*) AS abertos, sum(t."valorRestante") AS saldo FROM "Transacao" t
        WHERE t.tipo=${query.tipo}::"TipoTransacao" AND ${this.filtroSituacao('ABERTOS')} GROUP BY 1
      ) s ON s.pessoa=p.id
      WHERE ${where}
      ORDER BY (coalesce(s.abertos,0)>0) DESC, ${semAcento(nome)}, p.id
      LIMIT ${porPagina} OFFSET ${(pagina - 1) * porPagina}`);
    return {
      contrapartes: linhas.map(({ total: _total, saldo, ...linha }) => ({
        ...linha,
        saldo: texto(saldo),
      })),
      paginacao: paginar(pagina, porPagina, linhas[0]?.total ?? 0),
    };
  }
}
