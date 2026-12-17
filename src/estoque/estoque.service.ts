import { Prisma } from '@prisma/client';
import { stockBalance, lossWeight, physicalNumber } from '../common/utils/stock-transaction';
import { Injectable } from '@nestjs/common';

import { StatusVenda } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class EstoqueService {
  constructor(private readonly prisma: PrismaService) {}

  ////////////////////////////////////////////////////////////
  // RESUMO ESTOQUE
  ////////////////////////////////////////////////////////////

  async getResumoEstoque() {
    return this.prisma.$transaction(async tx => {

    ////////////////////////////////////////////////////////////
    // AGGREGATES
    ////////////////////////////////////////////////////////////

    const [comprasAgg, vendasAgg, comprasRecentes, vendasRecentes] =
      [
        //////////////////////////////////////////////////////////
        // COMPRAS
        //////////////////////////////////////////////////////////

        await tx.compra.aggregate({
          where: { OR: [{ status: { not: 'CANCELADA' } }, { cancelamentoMantemEstoque: true }] },
          _sum: {
            //////////////////////////////////////////////////////
            // ESTOQUE REAL
            //////////////////////////////////////////////////////

            kgBruto: true,

            //////////////////////////////////////////////////////
            // OPERACIONAL
            //////////////////////////////////////////////////////

            kgLiquido: true,

            //////////////////////////////////////////////////////
            // FINANCEIRO
            //////////////////////////////////////////////////////

            valorTotal: true,

            //////////////////////////////////////////////////////
            // FRUTAS
            //////////////////////////////////////////////////////

            quantidadeFrutas: true,

            mediaFruta: true,
          },

          _count: true,
        }),

        //////////////////////////////////////////////////////////
        // VENDAS
        //////////////////////////////////////////////////////////

        await tx.venda.aggregate({
          where: {
            OR: [{ status: { not: StatusVenda.CANCELADA } }, { cancelamentoSemRetorno: true }],
          },

          _sum: {
            //////////////////////////////////////////////////////
            // ESTOQUE REAL
            //////////////////////////////////////////////////////

            pesoBruto: true,

            //////////////////////////////////////////////////////
            // OPERACIONAL
            //////////////////////////////////////////////////////

            pesoLiquido: true,

            //////////////////////////////////////////////////////
            // FINANCEIRO
            //////////////////////////////////////////////////////

            valorTotal: true,

            //////////////////////////////////////////////////////
            // FRUTAS
            //////////////////////////////////////////////////////

            quantidadeFrutas: true,
          },

          _count: true,
        }),

        //////////////////////////////////////////////////////////
        // COMPRAS RECENTES
        //////////////////////////////////////////////////////////

        await tx.compra.findMany({
          where: { status: { not: 'CANCELADA' } },
          take: 20,

          include: {
            cliente: true,
            fornecedor: true,
          },

          orderBy: {
            dataCompra: 'desc',
          },
        }),

        //////////////////////////////////////////////////////////
        // VENDAS RECENTES
        //////////////////////////////////////////////////////////

        await tx.venda.findMany({
          where: {
            status: {
              not: StatusVenda.CANCELADA,
            },
          },

          take: 20,

          include: {
            cliente: true,
          },

          orderBy: {
            dataVenda: 'desc',
          },
        }),
      ];

    ////////////////////////////////////////////////////////////
    // COMPRAS
    ////////////////////////////////////////////////////////////

    const totalKgComprado = Number(comprasAgg._sum.kgBruto ?? 0);

    const totalKgLiquidoComprado = Number(comprasAgg._sum.kgLiquido ?? 0);

    const valorComprado = Number(comprasAgg._sum.valorTotal ?? 0);

    const totalFrutasCompradas = Number(comprasAgg._sum.quantidadeFrutas ?? 0);

    ////////////////////////////////////////////////////////////
    // MÉDIA OPERACIONAL
    ////////////////////////////////////////////////////////////

    const mediaFrutaGeral =
      comprasAgg._count > 0
        ? Number(comprasAgg._sum.mediaFruta ?? 0) / comprasAgg._count
        : 0;

    ////////////////////////////////////////////////////////////
    // VENDAS
    ////////////////////////////////////////////////////////////

    const totalKgVendido = Number(vendasAgg._sum.pesoBruto ?? 0);

    const totalKgLiquidoVendido = Number(vendasAgg._sum.pesoLiquido ?? 0);

    const valorVendido = Number(vendasAgg._sum.valorTotal ?? 0);

    const totalFrutasVendidas = Number(vendasAgg._sum.quantidadeFrutas ?? 0);

    ////////////////////////////////////////////////////////////
    // ESTOQUE REAL
    ////////////////////////////////////////////////////////////

    const saldoFisico = await stockBalance(tx);
    const estoqueDisponivelKg = physicalNumber(saldoFisico);
    const totalKgPerdido = (await lossWeight(tx)).toNumber();

    ////////////////////////////////////////////////////////////
    // TIMELINE COMPRAS
    ////////////////////////////////////////////////////////////

    const timelineCompras = comprasRecentes.map((compra) => ({
      id: compra.id,

      tipo: 'ENTRADA' as const,

      //////////////////////////////////////////////////////
      // CLIENTE
      //////////////////////////////////////////////////////

      cliente:
        compra.cliente?.nome ?? compra.fornecedor?.nome ?? 'Sem identificação',

      //////////////////////////////////////////////////////
      // IDENTIFICAÇÃO
      //////////////////////////////////////////////////////

      safra: compra.safra,

      modeloCaminhao: compra.modeloCaminhao,

      placa: compra.placa,

      numeroFolha: compra.numeroFolha,

      //////////////////////////////////////////////////////
      // PESAGEM
      //////////////////////////////////////////////////////

      // ================================================
      // ESTOQUE
      // ================================================

      kgBruto: Number(compra.kgBruto),

      // ================================================
      // OPERACIONAL
      // ================================================

      kgLiquido: Number(compra.kgLiquido),

      kgDescontado: Number(compra.kgDescontado),

      quantidadeFrutas: compra.quantidadeFrutas,

      mediaFruta: Number(compra.mediaFruta),

      //////////////////////////////////////////////////////
      // FINANCEIRO
      //////////////////////////////////////////////////////

      precoKg: Number(compra.precoKg),

      totalBruto: Number(compra.totalBruto),

      despesas: Number(compra.despesas),

      valor: Number(compra.valorTotal),

      //////////////////////////////////////////////////////
      // DATA
      //////////////////////////////////////////////////////

      data: compra.dataCompra,
    }));

    ////////////////////////////////////////////////////////////
    // TIMELINE VENDAS
    ////////////////////////////////////////////////////////////

    const timelineVendas = vendasRecentes.map((venda) => ({
      id: venda.id,

      tipo: 'SAIDA' as const,

      //////////////////////////////////////////////////////
      // CLIENTE
      //////////////////////////////////////////////////////

      cliente:
        venda.cliente?.nome ??
        venda.clienteNomeSnapshot ??
        'CLIENTE PENDENTE',

      //////////////////////////////////////////////////////
      // PEDIDO
      //////////////////////////////////////////////////////

      numeroPedido: venda.numeroPedido,

      //////////////////////////////////////////////////////
      // PESAGEM
      //////////////////////////////////////////////////////

      // ================================================
      // ESTOQUE
      // ================================================

      pesoBruto: Number(venda.pesoBruto),

      // ================================================
      // OPERACIONAL
      // ================================================

      pesoLiquido: Number(venda.pesoLiquido),

      pesoDesconto: Number(venda.pesoDesconto),

      quantidadeFrutas: venda.quantidadeFrutas,

      mediaFruta: venda.mediaFruta,

      //////////////////////////////////////////////////////
      // FINANCEIRO
      //////////////////////////////////////////////////////

      precoMelancia: Number(venda.precoMelancia),

      valorMelancia: Number(venda.valorMelancia),

      freteTotal: Number(venda.freteTotal ?? 0),

      valor: Number(venda.valorTotal),

      //////////////////////////////////////////////////////
      // STATUS
      //////////////////////////////////////////////////////

      status: venda.status,

      statusPagamento: venda.statusPagamento,

      //////////////////////////////////////////////////////
      // DATA
      //////////////////////////////////////////////////////

      data: venda.dataVenda,
    }));

    ////////////////////////////////////////////////////////////
    // TIMELINE FINAL
    ////////////////////////////////////////////////////////////

    const timeline = [...timelineCompras, ...timelineVendas]
      .sort((a, b) => {
        return b.data.getTime() - a.data.getTime();
      })
      .slice(0, 30);

    ////////////////////////////////////////////////////////////
    // RESPONSE
    ////////////////////////////////////////////////////////////

    return {
      //////////////////////////////////////////////////////////
      // ESTOQUE REAL
      //////////////////////////////////////////////////////////

      totalKgComprado,

      totalKgVendido,

      estoqueDisponivelKg,
      estoqueDisponivelExatoKg: saldoFisico.toString(),
      totalKgPerdido,
      perdasRecentes: await tx.perdaEstoque.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20 }),

      //////////////////////////////////////////////////////////
      // OPERACIONAL
      //////////////////////////////////////////////////////////

      totalKgLiquidoComprado,

      totalKgLiquidoVendido,

      //////////////////////////////////////////////////////////
      // FRUTAS
      //////////////////////////////////////////////////////////

      totalFrutasCompradas,

      totalFrutasVendidas,

      mediaFrutaGeral,

      //////////////////////////////////////////////////////////
      // FINANCEIRO
      //////////////////////////////////////////////////////////

      valorComprado,

      valorVendido,

      lucro: valorVendido - valorComprado,

      //////////////////////////////////////////////////////////
      // CONTADORES
      //////////////////////////////////////////////////////////

      totalCompras: comprasAgg._count,

      totalVendas: vendasAgg._count,

      //////////////////////////////////////////////////////////
      // TIMELINE
      //////////////////////////////////////////////////////////

      timeline,
    };
  
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  ////////////////////////////////////////////////////////////
  // MOVIMENTAÇÕES
  ////////////////////////////////////////////////////////////

  async movimentacoes() {
    return this.prisma.$transaction(async tx => {

    const [compras, vendas] = [
      //////////////////////////////////////////////////////////
      // COMPRAS
      //////////////////////////////////////////////////////////

      await tx.compra.findMany({
        include: {
          cliente: true,

          fornecedor: true,
        },

        orderBy: {
          dataCompra: 'desc',
        },

        take: 100,
      }),

      //////////////////////////////////////////////////////////
      // VENDAS
      //////////////////////////////////////////////////////////

      await tx.venda.findMany({
        where: {
          status: {
            not: StatusVenda.CANCELADA,
          },
        },

        include: {
          cliente: true,
        },

        orderBy: {
          dataVenda: 'desc',
        },

        take: 100,
      }),
    ];

    return { compras, vendas, perdas: await tx.perdaEstoque.findMany({ orderBy: [{ dataOperacional: 'desc' }, { id: 'desc' }], take: 100 }) };
  
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  ////////////////////////////////////////////////////////////
  // HISTÓRICO
  ////////////////////////////////////////////////////////////

  async historicoCompleto() {
    return this.prisma.$transaction(async tx => {

    ////////////////////////////////////////////////////////////
    // COMPRAS
    ////////////////////////////////////////////////////////////

    const compras = await tx.compra.findMany({
      include: {
        cliente: true,
      },

      orderBy: {
        dataCompra: 'desc',
      },
    });

    ////////////////////////////////////////////////////////////
    // VENDAS
    ////////////////////////////////////////////////////////////

    const vendas = await tx.venda.findMany({
      where: {
        status: {
          not: StatusVenda.CANCELADA,
        },
      },

      include: {
        cliente: true,
      },

      orderBy: {
        dataVenda: 'desc',
      },
    });

    ////////////////////////////////////////////////////////////
    // RESPONSE
    ////////////////////////////////////////////////////////////

    return { compras, vendas, perdas: await tx.perdaEstoque.findMany({ orderBy: [{ dataOperacional: 'desc' }, { id: 'desc' }] }) };
  
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
}
