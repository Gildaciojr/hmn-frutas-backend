import { filtroDeVisao } from '../common/utils/arquivo-operacao';
import { auditContext, requireAuditReason } from '../gestao/audit-context';
import { withOperationalIntention } from '../common/utils/operational-intention';
import { DuplicateDocumentRejection } from '../common/utils/intention-rejection';
import { DocumentKind, reserveDocumentNumber } from '../common/utils/document-number';
import type { VersaoEsperadaDto } from '../common/dto/versao-esperada.dto';
import { createWithIntention, type CreationIntent } from '../common/utils/operational-intention';
import { FinalidadeDespesa, ModalidadeVenda, ResponsabilidadeFrete, TipoIntencaoOperacional } from '@prisma/client';
import { aplicarDesconto, descontoInformado } from '../common/utils/desconto-financeiro';
import { telaDesatualizada, assertFreteNaRegraAtual, assertResponsabilidadeFrete, REGRA_FRETE_ATUAL, modalidadeDaResponsabilidade, tipoFreteDaResponsabilidade, totalDaVenda } from './venda-modalidade';
import { RetornoEstoque, SaldoFinanceiro } from '../common/dto/decisao-gestao.dto';
import { assertAdminActor, baixarSaldoTitulo, somaPagamentos } from '../common/utils/gestao-saldo';
import { assertExpectedVersion, type HttpMutationContext } from '../common/utils/operational-version';
import { assertSaleStock, assertStockTransition, assertUnchangedOrigin, originBalance, stockTransaction } from '../common/utils/stock-transaction';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  Prisma,
  StatusPagamento,
  StatusFinanceiro,
  StatusVenda,
  TipoTransacao,
  Venda,
} from '@prisma/client';

import {
  assertFinancialConsistency,
  financialProjection,
  isOverdue,
  paymentStatus,
  serializableTransaction,
} from '../financeiro/financial-state';
import { PrismaService } from '../prisma/prisma.service';

import { CreateVendaDto } from './dto/create-venda.dto';

import { SearchVendaDto } from './dto/search-venda.dto';
import { UpdateVendaDto } from './dto/update-venda.dto';
import { commercialValue, ConfirmacaoComercial } from '../common/utils/commercial-confirmation';
import { assertDerivedValue, assertFiniteValue, assertFruitCount, assertMoney, assertPrice, assertNumericFields, assertDecimalInputs } from '../common/utils/operational-values';
import {
  getBusinessTodayYmd,
  getOperationalDateRange,
  parseOperationalDate,
} from '../common/utils/report-period';

@Injectable()
export class VendasService {
  constructor(private readonly prisma: PrismaService) {}

  async search(filters: SearchVendaDto) {
    const page = filters.page ?? 1;
    const pageSize = filters.pageSize ?? 25;
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100 ||
      !Number.isSafeInteger((page - 1) * pageSize)
    ) {
      throw new BadRequestException('Página e tamanho de página inválidos');
    }
    const where: Prisma.VendaWhereInput = {};
    if (filters.status) where.status = filters.status;
    else if (filters.incluirSaldoEmAberto) {
      // Cancelamento comercial não apaga o financeiro: o saldo mantido continua cobrável.
      where.AND = [
        {
          OR: [
            { status: { not: StatusVenda.CANCELADA } },
            {
              status: StatusVenda.CANCELADA,
              transacoes: {
                some: {
                  statusFinanceiro: {
                    in: [StatusFinanceiro.PENDENTE, StatusFinanceiro.PARCIAL],
                  },
                  valorRestante: { gt: 0 },
                },
              },
            },
          ],
        },
      ];
    } else where.status = { not: StatusVenda.CANCELADA };
    // Visão operacional (ativas, canceladas, arquivadas, todas): só muda a visibilidade na lista operacional.
    if (!filters.incluirSaldoEmAberto) {
      const visao = await filtroDeVisao(
        this.prisma,
        'ArquivoVenda',
        filters.visao,
        StatusVenda.CANCELADA,
      );
      if (visao.id) where.id = visao.id;
      if (filters.visao) {
        delete where.status;
        if (filters.status) where.status = filters.status;
        else if (visao.status)
          where.status = visao.status as Prisma.VendaWhereInput['status'];
      }
    }
    if (filters.clienteId) where.clienteId = filters.clienteId;
    else if (filters.cliente?.trim()) {
      const nome = {
        contains: filters.cliente.trim(),
        mode: Prisma.QueryMode.insensitive,
      };
      where.OR = [{ cliente: { nome } }, { clienteNomeSnapshot: nome }];
    }
    for (const field of ['placa', 'numeroPedido'] as const) {
      const value = filters[field]?.trim();
      if (value)
        where[field] = { contains: value, mode: Prisma.QueryMode.insensitive };
    }
    // O romaneio visível é a folha da carga de origem; o número interno continua pesquisável.
    const romaneioBusca = filters.numeroRomaneio?.trim();
    if (romaneioBusca) {
      const contem = {
        contains: romaneioBusca,
        mode: Prisma.QueryMode.insensitive,
      };
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
        { OR: [{ numeroRomaneio: contem }, { compraOrigemNumeroFolha: contem }] },
      ];
    }
    if (filters.statusPagamento)
      where.statusPagamento = filters.statusPagamento;
    if (filters.dataInicio || filters.dataFim) {
      where.dataVenda = getOperationalDateRange(
        filters.dataInicio,
        filters.dataFim,
      );
    }
    return this.prisma.$transaction(
      async (tx) => {
        const [items, metrics, prices] = await Promise.all([
          tx.venda.findMany({
            where,
            select: {
              id: true,
              clienteId: true,
              clienteNomeSnapshot: true,
              transacoes: true,
              cliente: { select: { id: true, nome: true } },
              dataVenda: true,
              numeroPedido: true,
              numeroRomaneio: true,
              compraOrigemNumeroFolha: true,
              placa: true,
              pesoBruto: true,
              pesoDesconto: true,
              pesoLiquido: true,
              valorPorKg: true,
              valorMelancia: true,
              valorTotal: true,
              status: true,
              statusPagamento: true,
            },
            orderBy: [{ dataVenda: 'desc' }, { id: 'desc' }],
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
          tx.venda.aggregate({
            where,
            _count: { _all: true },
            _sum: { pesoLiquido: true, valorTotal: true },
          }),
          tx.venda.groupBy({
            by: ['valorPorKg'],
            where,
            _sum: { pesoLiquido: true },
          }),
        ]);
        const total = metrics._count._all;
        const kg = new Prisma.Decimal(metrics._sum.pesoLiquido ?? 0);
        const valor = new Prisma.Decimal(metrics._sum.valorTotal ?? 0);
        const comercial = prices.reduce(
          (sum, group) =>
            sum.add(
              new Prisma.Decimal(group._sum.pesoLiquido ?? 0).mul(
                group.valorPorKg,
              ),
            ),
          new Prisma.Decimal(0),
        );
        // valorPorKg materializes precoMelancia; aggregate weights by commercial price.
        return {
          items,
          summary: {
            operacoes: total,
            kgLiquidoVendido: kg.toNumber(),
            valorLiquidoVendido: valor.toNumber(),
            precoComercialMedioKg: kg.gt(0) ? comercial.div(kg).toNumber() : 0,
            ticketMedioLiquido: total > 0 ? valor.div(total).toNumber() : 0,
          },
          pagination: {
            total,
            page,
            pageSize,
            totalPages: Math.ceil(total / pageSize),
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  ////////////////////////////////////////////////////////////
  // CREATE
  ////////////////////////////////////////////////////////////

  async create(
    data: CreateVendaDto,
    usuario: {
      id: string;
      nome: string;
    },
      intent?: CreationIntent,
  ): Promise<Venda> {
    this.assertPagamentoPendente(data);
    return createWithIntention(this.prisma, usuario.id, TipoIntencaoOperacional.VENDA_CRIAR, data, intent, async (tx) => {
      const venda = await this.createInTransaction(tx, data, usuario);
      return intent ? tx.venda.findUniqueOrThrow({ where: { id: venda.id } }) : venda;
    });
  }

  assertPagamentoPendente(data: CreateVendaDto): void {
    if (
      data.statusPagamento !== undefined &&
      data.statusPagamento !== StatusPagamento.PENDENTE
    ) {
      throw new ConflictException(
        'Registre o recebimento pelo fluxo financeiro de pagamento',
      );
    }
  }

  /** Regras da venda dentro de uma transação já aberta (venda avulsa/vinculada ou com compra). */
  async createInTransaction(
    tx: Prisma.TransactionClient,
    data: CreateVendaDto,
    usuario: { id: string; nome: string },
  ): Promise<Venda> {
      // Só execuções novas passam por aqui: a repetição de uma operação já confirmada é respondida antes, pelo registro da intenção.
      if (data.responsabilidadeFrete !== undefined || data.custoFreteTransportador !== undefined) {
        throw telaDesatualizada();
      }

      ////////////////////////////////////////////////////////
      // CLIENTE
      ////////////////////////////////////////////////////////

      if (data.clienteId === null) {
        throw new BadRequestException(
          'clienteId deve ser omitido ou conter um cliente válido',
        );
      }

      const cliente =
        data.clienteId !== undefined
          ? await tx.cliente.findUnique({
              where: {
                id: data.clienteId,
              },
            })
          : null;

      if (cliente?.ativo === false) throw new BadRequestException("Cliente inativo não pode ser utilizado em nova venda.");
      if (data.clienteId !== undefined && !cliente) {
        throw new NotFoundException('Cliente não encontrado');
      }

      if (
        !cliente &&
        data.statusPagamento !== undefined &&
        data.statusPagamento !== StatusPagamento.PENDENTE
      ) {
        throw new BadRequestException(
          'Venda sem cliente deve permanecer com pagamento pendente',
        );
      }

      ////////////////////////////////////////////////////////
      // COMPRA DE ORIGEM
      ////////////////////////////////////////////////////////

      const compraOrigem = data.compraOrigemId
        ? await tx.compra.findUnique({
            where: {
              id: data.compraOrigemId,
            },
          })
        : null;

      if (data.compraOrigemId && !compraOrigem) {
        throw new NotFoundException('Compra de origem não encontrada');
      }

      if (compraOrigem && compraOrigem.status === 'CANCELADA') {
        throw new BadRequestException(
          'Não é possível utilizar uma compra cancelada como origem',
        );
      }

      ////////////////////////////////////////////////////////
      // VALIDAÇÕES
      ////////////////////////////////////////////////////////

      this.validarVenda(data);

      ////////////////////////////////////////////////////////
      // ESTOQUE REAL
      ////////////////////////////////////////////////////////

      await assertSaleStock(tx, compraOrigem, data.pesoBruto);

      ////////////////////////////////////////////////////////
      // PESAGEM
      ////////////////////////////////////////////////////////

      const pesoBruto = Number(data.pesoBruto);

      const pesoDesconto = Number(data.pesoDesconto ?? 0);

      ////////////////////////////////////////////////////////
      // PESO LÍQUIDO
      ////////////////////////////////////////////////////////

      const pesoLiquido = pesoBruto - pesoDesconto;
      if (pesoLiquido <= 0) throw new BadRequestException('Peso líquido inválido');
      assertDerivedValue(data.pesoLiquido, pesoLiquido, 'Peso líquido');
      assertDerivedValue(data.quantidadeKg, pesoLiquido, 'Quantidade KG');

      ////////////////////////////////////////////////////////
      // QUANTIDADE KG (COMPATIBILIDADE)
      ////////////////////////////////////////////////////////

      const quantidadeKg = pesoLiquido;

      ////////////////////////////////////////////////////////
      // MÉDIA
      ////////////////////////////////////////////////////////

      const mediaFruta = data.quantidadeFrutas && data.quantidadeFrutas > 0
            ? Number((pesoBruto / data.quantidadeFrutas).toFixed(1))
            : null;
      if (data.mediaFruta !== undefined && mediaFruta === null) {
        throw new BadRequestException('Informe a quantidade de frutas para calcular a média');
      }
      if (mediaFruta !== null) assertDerivedValue(data.mediaFruta, mediaFruta, 'Média da fruta');

      ////////////////////////////////////////////////////////
      // PREÇO MELANCIA
      ////////////////////////////////////////////////////////

      const precoMelancia = new Prisma.Decimal(data.precoMelancia);

      ////////////////////////////////////////////////////////
      // VALOR MELANCIA
      ////////////////////////////////////////////////////////

      const valorMelancia = commercialValue({
        confirmation: data.confirmacaoComercial,
        calculated: new Prisma.Decimal(pesoLiquido).mul(precoMelancia),
        supplied: data.valorMelancia,
        changed: false,
      });

      ////////////////////////////////////////////////////////
      // FRETE
      ////////////////////////////////////////////////////////

      const freteTotal =
        data.freteTotal !== undefined
          ? new Prisma.Decimal(data.freteTotal)
          : new Prisma.Decimal(0);

      ////////////////////////////////////////////////////////
      // TOTAL
      ////////////////////////////////////////////////////////

      // Frete e ICMS/outros informados nesta venda são descontados do total a receber.
      // O ICMS da compra de origem não é herdado: já foi descontado na própria compra.
      const icmsVenda = new Prisma.Decimal(data.icmsOutros ?? 0);
      const modalidadeVenda = data.modalidadeVenda ?? ModalidadeVenda.VENDA_COLOCADA;
      assertFreteNaRegraAtual(modalidadeVenda, valorMelancia, freteTotal);
      const valorComercial = totalDaVenda(modalidadeVenda, valorMelancia, freteTotal, icmsVenda, null, REGRA_FRETE_ATUAL);
      const desconto = descontoInformado(data.descontoFinanceiro);
      const valorTotal = aplicarDesconto(valorComercial, desconto);
      assertPrice(precoMelancia);
      assertMoney(valorMelancia, 'Valor da melancia', true);
      assertMoney(freteTotal, 'Frete');
      assertMoney(valorTotal, 'Valor total', true);
      // Clientes informam o total comercial; o desconto é aplicado só aqui.
      assertDerivedValue(data.valorTotal, valorComercial, 'Valor total', true);

      ////////////////////////////////////////////////////////
      // COMPATIBILIDADE LEGADA
      ////////////////////////////////////////////////////////

      const precoMercado =
        data.precoMercado !== undefined
          ? new Prisma.Decimal(data.precoMercado)
          : null;

      const precoFrete =
        data.precoFrete !== undefined
          ? new Prisma.Decimal(data.precoFrete)
          : null;

      const valorPorKg = precoMelancia;

      const precoFinal =
        data.precoFinal !== undefined
          ? new Prisma.Decimal(data.precoFinal)
          : null;

      const descontoFruta =
        data.descontoFruta !== undefined
          ? new Prisma.Decimal(data.descontoFruta)
          : null;

      const descontoValor =
        data.descontoValor !== undefined
          ? new Prisma.Decimal(data.descontoValor)
          : null;

      const icmsOutros =
        data.icmsOutros !== undefined
          ? new Prisma.Decimal(data.icmsOutros)
          : null;

      ////////////////////////////////////////////////////////
      // FOLHA DA COMPRA DE ORIGEM
      ////////////////////////////////////////////////////////

      const compraOrigemNumeroFolha = compraOrigem?.numeroFolha ?? null;

      ////////////////////////////////////////////////////////
      // PEDIDO
      ////////////////////////////////////////////////////////

      const numeroPedidoManual = this.normalizarNumeroPedido(data.numeroPedido);

      const numeroRomaneioManual = this.normalizarNumeroRomaneio(
        data.numeroRomaneio,
      );

      

      const numeroPedido =
        numeroPedidoManual !== null
          ? await reserveDocumentNumber(tx, DocumentKind.PEDIDO, numeroPedidoManual)
          : await this.gerarNumeroPedido(tx);

      ////////////////////////////////////////////////////////
      // ROMANEIO INTERNO
      ////////////////////////////////////////////////////////

      const numeroRomaneio =
        numeroRomaneioManual !== null
          ? await reserveDocumentNumber(tx, DocumentKind.ROMANEIO, numeroRomaneioManual)
          : await this.gerarNumeroRomaneio(tx);

      await this.validarNumeroPedidoDisponivel(tx, numeroPedido);

      await this.validarNumeroRomaneioDisponivel(tx, numeroRomaneio);

      ////////////////////////////////////////////////////////
      // SNAPSHOTS DA COMPRA DE ORIGEM
      ////////////////////////////////////////////////////////

      const motoristaNome = compraOrigem?.motoristaNome ?? data.motoristaNome;

      const motoristaTelefone =
        compraOrigem?.motoristaTelefone ?? data.motoristaTelefone;

      const qualidade =
        compraOrigem?.qualidadeFruta !== null &&
        compraOrigem?.qualidadeFruta !== undefined
          ? String(compraOrigem.qualidadeFruta)
          : data.qualidade;

      const telefoneVenda = data.telefone?.trim() || cliente?.telefone || null;

      const cidadeVenda = data.cidade?.trim() || cliente?.cidade || null;

      const localEntregaVenda =
        data.localEntrega?.trim() ||
        [cliente?.endereco, cliente?.bairro].filter(Boolean).join(' • ') ||
        null;

      ////////////////////////////////////////////////////////
      // VENDA
      ////////////////////////////////////////////////////////

      const venda = await tx.venda
        .create({
          data: {
            ////////////////////////////////////////////////////
            // CLIENTE
            ////////////////////////////////////////////////////

            clienteId: cliente?.id ?? null,

            //////////////////////////////////////////////////
            // COMPRA ORIGEM
            //////////////////////////////////////////////////

            compraOrigemId: compraOrigem?.id ?? null,

            compraOrigemNumeroFolha,

            ////////////////////////////////////////////////////
            // SNAPSHOT CLIENTE
            ////////////////////////////////////////////////////

            clienteNomeSnapshot: cliente?.nome ?? 'CLIENTE PENDENTE',

            clienteTelefoneSnapshot: cliente ? telefoneVenda : null,

            clienteDocumentoSnapshot: cliente?.cpf ?? cliente?.cnpj ?? null,

            clienteEnderecoSnapshot: cliente?.endereco ?? null,

            ////////////////////////////////////////////////////
            // IDENTIFICAÇÃO
            ////////////////////////////////////////////////////

            dataVenda: parseOperationalDate(
              data.dataVenda ?? getBusinessTodayYmd(),
            ),

            numeroPedido,

            produto: data.produto ?? 'Melancia',

            qualidade,

            cidade: cidadeVenda,

            telefone: telefoneVenda,

            localEntrega: localEntregaVenda,

            ////////////////////////////////////////////////////
            // ROMANEIO
            ////////////////////////////////////////////////////

            numeroRomaneio,

            destino: data.destino,

            tipoFrete: null,

            regraFrete: REGRA_FRETE_ATUAL,

            modalidadeVenda,

            ////////////////////////////////////////////////////
            // CAMINHÃO
            ////////////////////////////////////////////////////

            placa: data.placa?.trim().toUpperCase(),

            modeloCaminhao: data.modeloCaminhao,

            ////////////////////////////////////////////////////
            // MOTORISTA
            ////////////////////////////////////////////////////

            motoristaNome,

            motoristaTelefone,

            motoristaCpf: data.motoristaCpf,

            ////////////////////////////////////////////////////
            // PESAGEM
            ////////////////////////////////////////////////////

            pesoBruto,

            pesoDesconto,

            pesoLiquido,

            quantidadeKg,

            quantidadeFrutas: data.quantidadeFrutas,

            mediaFruta,

            ////////////////////////////////////////////////////
            // FINANCEIRO
            ////////////////////////////////////////////////////

            precoMelancia,

            observacaoPreco: data.observacaoPreco,

            precoMercado,

            precoFrete,

            valorPorKg,

            precoFinal,

            descontoFruta,

            descontoValor,

            icmsOutros,

            icmsNoCalculo: true,

            valorMelancia,

            freteTotal,

            valorTotal,

            descontoFinanceiro: desconto.gt(0) ? desconto : null,

            ////////////////////////////////////////////////////
            // STATUS PAGAMENTO
            ////////////////////////////////////////////////////

            statusPagamento: StatusPagamento.PENDENTE,

            ////////////////////////////////////////////////////
            // STATUS OPERACIONAL
            ////////////////////////////////////////////////////

            status: StatusVenda.ABERTA,

            ////////////////////////////////////////////////////
            // AUDITORIA
            ////////////////////////////////////////////////////

            usuarioResponsavelId: usuario.id,

            usuarioResponsavelNome: usuario.nome,

            ////////////////////////////////////////////////////
            // OBSERVAÇÕES
            ////////////////////////////////////////////////////

            observacoes: data.observacoes,
          },
        })
        .catch((error: unknown) => {
          this.lancarErroNumeroOperacionalDuplicadoSeNecessario(error);

          throw error;
        });

      ////////////////////////////////////////////////////////
      // FINANCEIRO
      ////////////////////////////////////////////////////////

      await tx.transacao.create({
        data: {
          //////////////////////////////////////////////////////
          // TIPO
          //////////////////////////////////////////////////////

          tipo: TipoTransacao.ENTRADA,

          //////////////////////////////////////////////////////
          // VALORES
          //////////////////////////////////////////////////////

          valor: valorTotal,

          valorPago: new Prisma.Decimal(0),

          valorRestante: valorTotal,

          //////////////////////////////////////////////////////
          // STATUS
          //////////////////////////////////////////////////////

          statusFinanceiro: 'PENDENTE',

          //////////////////////////////////////////////////////
          // RELAÇÕES
          //////////////////////////////////////////////////////

          clienteId: cliente?.id ?? null,

          vendaId: venda.id,

          //////////////////////////////////////////////////////
          // DESCRIÇÃO
          //////////////////////////////////////////////////////

          descricao: `Venda pedido ${numeroPedido}`,

          //////////////////////////////////////////////////////
          // VENCIMENTO
          //////////////////////////////////////////////////////

          // Opcional: só fica registrado quando o usuário informa.
          vencimento: data.vencimento ? parseOperationalDate(data.vencimento) : null,
        },
      });

      return venda;
  }

  ////////////////////////////////////////////////////////////
  // FIND ALL
  ////////////////////////////////////////////////////////////

  async findAll(): Promise<
    Prisma.VendaGetPayload<{
      include: {
        cliente: true;
        transacoes: true;
      };
    }>[]
  > {
    const vendas = await this.prisma.venda.findMany({
      include: {
        cliente: true,
        compraOrigem: true,
        transacoes: true,
      },

      orderBy: {
        createdAt: 'desc',
      },

      take: 200,
    });
    return vendas.map((venda) => ({
      ...venda,
      transacoes: venda.transacoes.map((title) => ({
        ...title,
        vencido:
          title.statusFinanceiro !== StatusFinanceiro.CANCELADO &&
          new Prisma.Decimal(title.valorRestante ?? 0).gt(0) &&
          isOverdue(title.vencimento),
      })),
    }));
  }

  ////////////////////////////////////////////////////////////
  // FIND BY CLIENTE
  ////////////////////////////////////////////////////////////

  async findByCliente(clienteId: string): Promise<
    Prisma.VendaGetPayload<{
      include: {
        cliente: true;
      };
    }>[]
  > {
    return this.prisma.venda.findMany({
      where: {
        clienteId,
      },

      include: {
        cliente: true,
        compraOrigem: true,
      },

      orderBy: {
        createdAt: 'desc',
      },

      take: 100,
    });
  }

  ////////////////////////////////////////////////////////////
  // FIND BY PEDIDO
  ////////////////////////////////////////////////////////////

  async findByPedido(numeroPedido: string): Promise<
    Prisma.VendaGetPayload<{
      include: {
        cliente: true;

        transacoes: {
          include: {
            pagamentos: true;
          };
        };
      };
    }>
  > {
    const venda = await this.prisma.venda.findFirst({
      where: {
        numeroPedido,
      },

      include: {
        cliente: true,
        compraOrigem: true,

        transacoes: {
          include: {
            pagamentos: {
              orderBy: {
                createdAt: 'desc',
              },
            },
          },
        },
      },
    });

    if (!venda) {
      throw new NotFoundException('Pedido não encontrado');
    }

    return venda;
  }

  ////////////////////////////////////////////////////////////
  // FIND ONE
  ////////////////////////////////////////////////////////////

  async findOne(id: string): Promise<
    Prisma.VendaGetPayload<{
      include: {
        cliente: true;

        transacoes: {
          include: {
            pagamentos: true;
          };
        };
      };
    }>
  > {
    const venda = await this.prisma.venda.findUnique({
      where: {
        id,
      },

      include: {
        cliente: true,
        compraOrigem: true,

        transacoes: {
          include: {
            pagamentos: {
              orderBy: {
                createdAt: 'desc',
              },
            },
          },
        },
      },
    });

    if (!venda) {
      throw new NotFoundException('Venda não encontrada');
    }

    return venda;
  }

  ////////////////////////////////////////////////////////////
  // FIND BY ROMANEIO
  ////////////////////////////////////////////////////////////

  async findByRomaneio(numeroRomaneio: string): Promise<
    Prisma.VendaGetPayload<{
      include: {
        cliente: true;

        transacoes: true;
      };
    }>
  > {
    const venda = await this.prisma.venda.findFirst({
      where: {
        numeroRomaneio,
      },

      include: {
        cliente: true,

        compraOrigem: true,

        transacoes: true,
      },
    });

    if (!venda) {
      throw new NotFoundException('Romaneio não encontrado');
    }

    return venda;
  }

  ////////////////////////////////////////////////////////////
  // VALIDAR
  ////////////////////////////////////////////////////////////

  private validarVenda(data: CreateVendaDto): void {
    this.validarNumeros(data);
    assertFiniteValue(data.pesoBruto, 'Peso bruto');
    assertFiniteValue(data.pesoDesconto ?? 0, 'Peso desconto');
    assertFiniteValue(data.precoMelancia, 'Preço da melancia');
    if (data.quantidadeFrutas !== undefined) assertFruitCount(data.quantidadeFrutas);
    if (!data.pesoBruto || data.pesoBruto <= 0) {
      throw new BadRequestException('Peso bruto inválido');
    }

    if (!data.precoMelancia || data.precoMelancia <= 0) {
      throw new BadRequestException('Preço da melancia inválido');
    }

    if (data.quantidadeFrutas !== undefined && data.quantidadeFrutas <= 0) {
      throw new BadRequestException('Quantidade de frutas inválida');
    }

    if (data.pesoDesconto !== undefined && data.pesoDesconto < 0) {
      throw new BadRequestException('Peso desconto inválido');
    }
  }

  private normalizarNumeroPedido(numeroPedido?: string | null): string | null {
    return this.normalizarNumeroOperacional(numeroPedido, 'pedido');
  }

  private validarNumeros(data: UpdateVendaDto): void {
    assertDecimalInputs(data, [
      { field: 'precoMelancia', precision: 10, minimum: 0.01 }, { field: 'valorPorKg', precision: 10, minimum: 0.01 },
      ...['precoMercado', 'precoFrete', 'precoFinal', 'descontoFruta', 'descontoValor', 'icmsOutros'].map((field): { field: string; precision: 10; minimum: number } => ({ field, precision: 10, minimum: 0 })),
      ...['valorMelancia', 'freteTotal', 'valorTotal'].map((field): { field: string; precision: 12; minimum: number } => ({ field, precision: 12, minimum: 0 })),
    ]);
    assertNumericFields(data, ['pesoBruto', 'pesoDesconto', 'pesoLiquido', 'quantidadeKg', 'quantidadeFrutas',
      'mediaFruta', 'precoMelancia', 'valorMelancia', 'freteTotal', 'valorTotal', 'icmsOutros']);
  }

  private normalizarNumeroRomaneio(
    numeroRomaneio?: string | null,
  ): string | null {
    return this.normalizarNumeroOperacional(numeroRomaneio, 'romaneio');
  }

  private normalizarNumeroOperacional(
    numero: string | null | undefined,
    campo: 'pedido' | 'romaneio',
  ): string | null {
    if (numero === undefined) {
      return null;
    }

    if (numero === null) {
      throw new BadRequestException(this.mensagemNumeroInvalido(campo));
    }

    const numeroNormalizado = numero.trim();

    if (!numeroNormalizado) {
      throw new BadRequestException(this.mensagemNumeroInvalido(campo));
    }

    if (!/^\d+$/.test(numeroNormalizado)) {
      throw new BadRequestException(this.mensagemNumeroSomenteNumeros(campo));
    }

    return numeroNormalizado;
  }

  private mensagemNumeroInvalido(campo: 'pedido' | 'romaneio'): string {
    return campo === 'pedido'
      ? 'Número do pedido inválido'
      : 'Número do romaneio inválido';
  }

  private mensagemNumeroSomenteNumeros(campo: 'pedido' | 'romaneio'): string {
    return campo === 'pedido'
      ? 'Número do pedido deve conter somente números'
      : 'Número do romaneio deve conter somente números';
  }

  

  private async validarNumeroPedidoDisponivel(
    tx: Prisma.TransactionClient,
    numeroPedido: string,
    vendaIdIgnorado?: string,
  ): Promise<void> {
    const where: Prisma.VendaWhereInput = {
      numeroPedido,
    };

    if (vendaIdIgnorado) {
      where.id = {
        not: vendaIdIgnorado,
      };
    }

    const vendaExistente = await tx.venda.findFirst({
      where,
      select: {
        id: true,
      },
    });

    if (vendaExistente) {
      throw new DuplicateDocumentRejection('Número do pedido já existe');
    }
  }

  private async validarNumeroRomaneioDisponivel(
    tx: Prisma.TransactionClient,
    numeroRomaneio: string,
    vendaIdIgnorado?: string,
  ): Promise<void> {
    const where: Prisma.VendaWhereInput = {
      numeroRomaneio,
    };

    if (vendaIdIgnorado) {
      where.id = {
        not: vendaIdIgnorado,
      };
    }

    const vendaExistente = await tx.venda.findFirst({
      where,
      select: {
        id: true,
      },
    });

    if (vendaExistente) {
      throw new DuplicateDocumentRejection('Número do romaneio já existe');
    }
  }

  private lancarErroNumeroOperacionalDuplicadoSeNecessario(
    error: unknown,
  ): void {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== 'P2002'
    ) {
      return;
    }

    if (this.erroUnicoContemCampo(error, 'numeroPedido')) {
      throw new DuplicateDocumentRejection('Número do pedido já existe');
    }

    if (this.erroUnicoContemCampo(error, 'numeroRomaneio')) {
      throw new DuplicateDocumentRejection('Número do romaneio já existe');
    }
  }

  private erroUnicoContemCampo(
    error: Prisma.PrismaClientKnownRequestError,
    campo: 'numeroPedido' | 'numeroRomaneio',
  ): boolean {
    const target = error.meta?.target;

    if (Array.isArray(target)) {
      return target.some(
        (item) => typeof item === 'string' && item.includes(campo),
      );
    }

    return typeof target === 'string' && target.includes(campo);
  }

  ////////////////////////////////////////////////////////////
  // PEDIDO
  ////////////////////////////////////////////////////////////

  private async gerarNumeroPedido(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    return reserveDocumentNumber(tx, DocumentKind.PEDIDO);
  }

  ////////////////////////////////////////////////////////////
  // ROMANEIO
  ////////////////////////////////////////////////////////////

  private async gerarNumeroRomaneio(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    return reserveDocumentNumber(tx, DocumentKind.ROMANEIO);
  }

  ////////////////////////////////////////////////////////////
  // UPDATE
  ////////////////////////////////////////////////////////////

  async update(id: string, data: UpdateVendaDto, http?: HttpMutationContext): Promise<Venda> {
    this.validarNumeros(data);
    if (
      data.statusPagamento !== undefined &&
      data.statusPagamento !== StatusPagamento.PENDENTE
    )
      throw new ConflictException(
        'Registre o recebimento pelo fluxo financeiro de pagamento',
      );
    return stockTransaction(this.prisma, async (tx): Promise<Venda> => {
      if (http?.requireVersion) await assertExpectedVersion(tx, 'VENDA', id, data.versaoEsperada);
      const venda = await tx.venda.findUnique({
        where: {
          id,
        },

        include: {
          cliente: true,

          compraOrigem: true,

          transacoes: {
            include: {
              pagamentos: true,
            },
          },
        },
      });

      if (!venda) {
        throw new NotFoundException('Venda não encontrada');
      }

      assertUnchangedOrigin(data.compraOrigemId, venda.compraOrigemId);

      if (venda.status === StatusVenda.CANCELADA) {
        throw new BadRequestException('Venda cancelada não pode ser editada');
      }

      if (venda.transacoes.length !== 1) {
        throw new BadRequestException('Estrutura financeira da venda inválida');
      }

      const transacao = venda.transacoes[0];
      if (venda.transacoes.some((t) => t.substituidaPorAcordoId)) throw new ConflictException('Operação vinculada a acordo consolidado. A edição não pode alterar seus títulos.');

      if (!transacao) {
        throw new BadRequestException(
          'Transação financeira da venda não encontrada',
        );
      }

      assertFinancialConsistency(
        transacao,
        transacao.pagamentos.reduce(
          (sum, payment) => sum.add(payment.valor),
          new Prisma.Decimal(0),
        ),
      );
      const pagosTitulo = somaPagamentos(transacao);
      const comPagamento = pagosTitulo.gt(0);
      if (comPagamento) {
        await assertAdminActor(tx, 'Corrigir uma venda com recebimento exige perfil administrativo.');
        requireAuditReason();
      }

      if (data.clienteId === null) {
        throw new BadRequestException(
          'clienteId deve ser omitido ou conter um cliente válido',
        );
      }

      const clienteId =
        data.clienteId !== undefined ? data.clienteId : venda.clienteId;

      const cliente =
        clienteId !== null
          ? await tx.cliente.findUnique({
              where: {
                id: clienteId,
              },
            })
          : null;

      if (cliente?.ativo === false && clienteId !== venda.clienteId) throw new BadRequestException('Novo cliente está inativo.');
      if (clienteId !== venda.clienteId) requireAuditReason();
      if (clienteId !== null && !cliente) {
        throw new NotFoundException('Cliente não encontrado');
      }

      if (
        clienteId === null &&
        data.statusPagamento !== undefined &&
        data.statusPagamento !== StatusPagamento.PENDENTE
      ) {
        throw new BadRequestException(
          'Venda sem cliente deve permanecer com pagamento pendente',
        );
      }

      const pesoBruto = data.pesoBruto ?? venda.pesoBruto;

      const pesoDesconto = data.pesoDesconto ?? venda.pesoDesconto ?? 0;

      assertFiniteValue(pesoBruto, 'Peso bruto');
      assertFiniteValue(pesoDesconto, 'Peso desconto');

      if (pesoBruto <= 0) {
        throw new BadRequestException('Peso bruto inválido');
      }

      if (pesoDesconto < 0) {
        throw new BadRequestException('Peso desconto inválido');
      }

      const pesagemAlterada = pesoBruto !== venda.pesoBruto || pesoDesconto !== venda.pesoDesconto;
      const recalcularPesagem = pesagemAlterada || data.confirmacaoComercial === ConfirmacaoComercial.RECALCULAR;
      const pesoLiquido = recalcularPesagem ? pesoBruto - pesoDesconto : venda.pesoLiquido;
      if (pesoDesconto >= pesoBruto) throw new BadRequestException('Peso desconto deve ser menor que o bruto');
      assertDerivedValue(data.pesoLiquido, pesoLiquido, 'Peso líquido');
      assertDerivedValue(data.quantidadeKg, pesoLiquido, 'Quantidade KG');

      if (pesoLiquido <= 0) {
        throw new BadRequestException('Peso líquido inválido');
      }

      const quantidadeFrutas =
        data.quantidadeFrutas ?? venda.quantidadeFrutas ?? undefined;

      if (quantidadeFrutas !== undefined) assertFruitCount(quantidadeFrutas);

      if (quantidadeFrutas !== undefined && quantidadeFrutas <= 0) {
        throw new BadRequestException('Quantidade de frutas inválida');
      }

      const mediaFruta = !recalcularPesagem && quantidadeFrutas === (venda.quantidadeFrutas ?? undefined)
          ? venda.mediaFruta
          : quantidadeFrutas && quantidadeFrutas > 0
            ? Number((pesoBruto / quantidadeFrutas).toFixed(1))
            : null;
      if (data.mediaFruta !== undefined && mediaFruta === null) {
        throw new BadRequestException('Informe a quantidade de frutas para calcular a média');
      }
      if (mediaFruta !== null) assertDerivedValue(data.mediaFruta, mediaFruta, 'Média da fruta');

      const precoMelancia = new Prisma.Decimal(
        data.precoMelancia ?? venda.precoMelancia,
      );

      if (precoMelancia.lte(0)) {
        throw new BadRequestException('Preço da melancia inválido');
      }

      const freteTotal =
        data.freteTotal !== undefined
          ? new Prisma.Decimal(data.freteTotal)
          : new Prisma.Decimal(venda.freteTotal ?? 0);

      if (freteTotal.lt(0)) {
        throw new BadRequestException('Frete inválido');
      }

      // Omitir a modalidade preserva a persistida; mudar exige confirmação que recompõe o total.
      if (venda.regraFrete === REGRA_FRETE_ATUAL && (data.responsabilidadeFrete !== undefined || data.custoFreteTransportador !== undefined))
        throw new BadRequestException('Esta venda usa apenas Colocado ou + Frete. Atualize a página e tente novamente.');
      const responsabilidadeFrete = data.responsabilidadeFrete ?? venda.responsabilidadeFrete;
      const conversaoFrete = data.responsabilidadeFrete !== undefined && data.responsabilidadeFrete !== venda.responsabilidadeFrete;
      const custoFreteTransportador = responsabilidadeFrete === ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE
        ? (data.custoFreteTransportador !== undefined ? new Prisma.Decimal(data.custoFreteTransportador) : venda.custoFreteTransportador)
        : null;
      assertResponsabilidadeFrete(responsabilidadeFrete, freteTotal, custoFreteTransportador === null ? undefined : Number(custoFreteTransportador));
      if (conversaoFrete && responsabilidadeFrete !== ResponsabilidadeFrete.EMPRESA_PAGA && responsabilidadeFrete !== ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE) {
        const pagoTransportador = await tx.despesaOperacional.aggregate({
          where: { vendaId: venda.id, finalidade: FinalidadeDespesa.FRETE_VENDA, transacao: { statusFinanceiro: { not: StatusFinanceiro.CANCELADO } } },
          _count: true,
        });
        if (pagoTransportador._count > 0)
          throw new ConflictException({ code: 'FRETE_COM_PAGAMENTOS', message: 'Há pagamentos ao transportador vinculados a esta venda. Cancele esses pagamentos antes de mudar a responsabilidade pelo frete.' });
      }
      const modalidadeVenda = modalidadeDaResponsabilidade(responsabilidadeFrete) ?? data.modalidadeVenda ?? venda.modalidadeVenda;
      const modalidadeAlterada = modalidadeVenda !== venda.modalidadeVenda || conversaoFrete;
      if (modalidadeAlterada && data.confirmacaoComercial !== ConfirmacaoComercial.RECALCULAR &&
        data.confirmacaoComercial !== ConfirmacaoComercial.NEGOCIAR) {
        throw new ConflictException('Alterar a modalidade da venda muda o total: confirme com RECALCULAR ou NEGOCIAR.');
      }
      const baseAlterada = modalidadeAlterada || pesagemAlterada || !precoMelancia.eq(venda.precoMelancia) ||
        !freteTotal.eq(venda.freteTotal ?? 0) ||
        quantidadeFrutas !== (venda.quantidadeFrutas ?? undefined);
      const auxiliaresAlterados = (["precoMercado", "precoFrete", "precoFinal", "descontoFruta", "descontoValor", "icmsOutros"] as const).some(field => data[field] !== undefined && !new Prisma.Decimal(data[field]!).eq(venda[field] ?? 0));
      const valorMelancia = commercialValue({
        confirmation: data.confirmacaoComercial,
        previous: venda.valorMelancia,
        calculated: new Prisma.Decimal(pesoLiquido).mul(precoMelancia),
        supplied: data.valorMelancia,
        changed: baseAlterada || auxiliaresAlterados,
      });
      const preserveBase = !baseAlterada && !auxiliaresAlterados && data.confirmacaoComercial === undefined;
      const descontoAnterior = new Prisma.Decimal(venda.descontoFinanceiro ?? 0);
      const desconto = descontoInformado(data.descontoFinanceiro, venda.descontoFinanceiro);
      const descontoAlterado = !desconto.eq(descontoAnterior);
      const preserveCommercial = preserveBase && !descontoAlterado;
      if (descontoAlterado) requireAuditReason();
      if (!preserveCommercial && !transacao.valor.eq(venda.valorTotal)) {
        throw new ConflictException('Divergência entre venda e título. Conciliação individual autorizada necessária antes de alterar valores.');
      }
      const dataVendaAlterada = data.dataVenda !== undefined && data.dataVenda.slice(0, 10) !== venda.dataVenda.toISOString().slice(0, 10);
      const icmsAlterado = data.icmsOutros !== undefined && !new Prisma.Decimal(data.icmsOutros).eq(venda.icmsOutros ?? 0);
      const aplicaIcms = venda.icmsNoCalculo || icmsAlterado;
      const icmsVenda = new Prisma.Decimal(aplicaIcms ? data.icmsOutros ?? venda.icmsOutros ?? 0 : 0);
      const valorComercial = preserveBase ? venda.valorTotal.add(descontoAnterior) : totalDaVenda(modalidadeVenda, valorMelancia, freteTotal, icmsVenda, responsabilidadeFrete, venda.regraFrete);
      const valorTotal = preserveCommercial ? venda.valorTotal : aplicarDesconto(valorComercial, desconto);
      assertDerivedValue(data.valorTotal, valorComercial, 'Valor total', true);
      if (venda.regraFrete === REGRA_FRETE_ATUAL && !preserveCommercial) assertFreteNaRegraAtual(modalidadeVenda, valorMelancia, freteTotal);
      const valorMuda = !preserveCommercial && !valorTotal.eq(transacao.valor);
      if (valorMuda && new Prisma.Decimal(transacao.valorBaixado ?? 0).gt(0))
        throw new ConflictException('O saldo desta venda já foi encerrado. Alterar o valor exige reabertura formal, que ainda não está habilitada.');
      if (valorMuda && comPagamento && data.confirmarComPagamentos !== true)
        throw new ConflictException({ code: 'CONFIRMACAO_PAGAMENTOS', message: 'Esta venda já recebeu pagamentos. Confirme a correção para recalcular o saldo sem alterar o caixa.' });
      if (comPagamento && clienteId !== venda.clienteId && data.confirmarTitularidade !== true)
        throw new ConflictException({ code: 'CONFIRMACAO_TITULARIDADE', message: 'Esta venda já recebeu pagamentos. Trocar o cliente move o título e o saldo para o novo cliente; os pagamentos permanecem registrados com o pagador original. Confirme a troca de titularidade.' });
      const projecao = financialProjection(valorTotal, pagosTitulo, new Prisma.Decimal(transacao.valorBaixado ?? 0));

      assertPrice(precoMelancia);
      assertMoney(valorMelancia, 'Valor da melancia', true);
      assertMoney(freteTotal, 'Frete');
      assertMoney(valorTotal, 'Valor total', true);

      if (valorTotal.lte(0)) {
        throw new BadRequestException('Valor total inválido');
      }

      await assertSaleStock(tx, venda.compraOrigem, pesoBruto, venda);

      const telefoneVenda =
        data.telefone?.trim() || cliente?.telefone || venda.telefone || null;

      const cidadeVenda =
        data.cidade?.trim() || cliente?.cidade || venda.cidade || null;

      const localEntregaVenda =
        data.localEntrega?.trim() ||
        [cliente?.endereco, cliente?.bairro].filter(Boolean).join(' • ') ||
        venda.localEntrega ||
        null;

      const numeroPedido =
        data.numeroPedido !== undefined
          ? this.normalizarNumeroPedido(data.numeroPedido)
          : venda.numeroPedido;

      const numeroRomaneio =
        data.numeroRomaneio !== undefined
          ? this.normalizarNumeroRomaneio(data.numeroRomaneio)
          : venda.numeroRomaneio;

      if (!numeroPedido) {
        throw new BadRequestException('Número do pedido inválido');
      }

      if (!numeroRomaneio) {
        throw new BadRequestException('Número do romaneio inválido');
      }



      await this.validarNumeroPedidoDisponivel(tx, numeroPedido, venda.id);

      await this.validarNumeroRomaneioDisponivel(tx, numeroRomaneio, venda.id);

      const vendaAtualizada = await tx.venda
        .update({
          where: {
            id,
          },

          data: {
            clienteId,

            clienteNomeSnapshot: cliente?.nome ?? 'CLIENTE PENDENTE',

            clienteTelefoneSnapshot: cliente ? telefoneVenda : null,

            clienteDocumentoSnapshot: cliente?.cpf ?? cliente?.cnpj ?? null,

            clienteEnderecoSnapshot: cliente?.endereco ?? null,

            dataVenda: dataVendaAlterada && data.dataVenda
              ? new Date(data.dataVenda)
              : venda.dataVenda,

            numeroPedido,

            produto: data.produto ?? venda.produto,

            qualidade: data.qualidade ?? venda.qualidade,

            cidade: cidadeVenda,

            telefone: telefoneVenda,

            localEntrega: localEntregaVenda,

            numeroRomaneio,

            destino: data.destino ?? venda.destino,

            tipoFrete: venda.regraFrete === REGRA_FRETE_ATUAL ? null : conversaoFrete || data.responsabilidadeFrete !== undefined ? tipoFreteDaResponsabilidade(responsabilidadeFrete) ?? data.tipoFrete ?? venda.tipoFrete : data.tipoFrete ?? venda.tipoFrete,

            modalidadeVenda,

            responsabilidadeFrete,

            custoFreteTransportador,

            placa: data.placa?.trim().toUpperCase() ?? venda.placa,

            modeloCaminhao: data.modeloCaminhao ?? venda.modeloCaminhao,

            motoristaNome: data.motoristaNome ?? venda.motoristaNome,

            motoristaTelefone:
              data.motoristaTelefone ?? venda.motoristaTelefone,

            motoristaCpf: data.motoristaCpf ?? venda.motoristaCpf,

            pesoBruto,

            pesoDesconto,

            pesoLiquido,

            quantidadeKg: recalcularPesagem ? pesoLiquido : venda.quantidadeKg,

            quantidadeFrutas,

            mediaFruta,

            precoMelancia,

            observacaoPreco: data.observacaoPreco ?? venda.observacaoPreco,

            precoMercado:
              data.precoMercado !== undefined
                ? new Prisma.Decimal(data.precoMercado)
                : venda.precoMercado,

            precoFrete:
              data.precoFrete !== undefined
                ? new Prisma.Decimal(data.precoFrete)
                : venda.precoFrete,

            valorPorKg: baseAlterada || data.confirmacaoComercial === ConfirmacaoComercial.RECALCULAR ? precoMelancia : venda.valorPorKg,

            precoFinal:
              data.precoFinal !== undefined
                ? new Prisma.Decimal(data.precoFinal)
                : venda.precoFinal,

            descontoFruta:
              data.descontoFruta !== undefined
                ? new Prisma.Decimal(data.descontoFruta)
                : venda.descontoFruta,

            descontoValor:
              data.descontoValor !== undefined
                ? new Prisma.Decimal(data.descontoValor)
                : venda.descontoValor,

            icmsOutros:
              data.icmsOutros !== undefined
                ? new Prisma.Decimal(data.icmsOutros)
                : venda.icmsOutros,

            valorMelancia,

            freteTotal: baseAlterada ? freteTotal : venda.freteTotal,
            icmsNoCalculo: aplicaIcms,

            descontoFinanceiro: desconto.gt(0) ? desconto : null,

            valorTotal,

            statusPagamento: preserveCommercial ? venda.statusPagamento : paymentStatus(projecao.statusFinanceiro, pagosTitulo),

            observacoes: data.observacoes ?? venda.observacoes,
          },
        })
        .catch((error: unknown) => {
          this.lancarErroNumeroOperacionalDuplicadoSeNecessario(error);

          throw error;
        });

      // Vencimento informado prevalece. Sem informação, só acompanha a data da venda
      // nos títulos antigos, em que o vencimento era a própria data da venda.
      const vencimentoSegueData = dataVendaAlterada && data.vencimento === undefined &&
        transacao.vencimento?.toISOString().slice(0, 10) === venda.dataVenda.toISOString().slice(0, 10);

      if (!preserveCommercial || dataVendaAlterada || data.vencimento !== undefined || clienteId !== venda.clienteId || numeroPedido !== venda.numeroPedido) await tx.transacao.update({
        where: {
          id: transacao.id,
        },

        data: {
          ...(!preserveCommercial
            ? {
                valor: valorTotal,
                valorOriginal: transacao.valorOriginal ?? transacao.valor,
                valorPago: projecao.valorPago,
                valorRestante: projecao.valorRestante,
                valorExcedente: projecao.valorExcedente,
                statusFinanceiro: projecao.statusFinanceiro,
              }
            : {}),

          clienteId,

          ...(vencimentoSegueData && data.dataVenda ? { vencimento: new Date(data.dataVenda) } : {}),
          ...(data.vencimento !== undefined ? { vencimento: data.vencimento ? parseOperationalDate(data.vencimento) : null } : {}),

          descricao: `Venda pedido ${numeroPedido}`,
        },
      });

      return http?.requireVersion ? tx.venda.findUniqueOrThrow({ where: { id } }) : vendaAtualizada;
    });
  }

  ////////////////////////////////////////////////////////////
  // STATUS PAGAMENTO
  ////////////////////////////////////////////////////////////

  async atualizarPagamento(
    id: string,
    statusPagamento: StatusPagamento,
  ): Promise<Venda> {
    return serializableTransaction(this.prisma, async (tx) => {
      const venda = await tx.venda.findUnique({
        where: { id },
        include: { transacoes: { include: { pagamentos: true } } },
      });
      if (!venda) throw new NotFoundException('Venda não encontrada');
      const titles = venda.transacoes.filter(
        (title) =>
          title.tipo === TipoTransacao.ENTRADA &&
          title.statusFinanceiro !== StatusFinanceiro.CANCELADO,
      );
      for (const title of titles)
        assertFinancialConsistency(
          title,
          title.pagamentos.reduce(
            (sum, event) => sum.add(event.valor),
            new Prisma.Decimal(0),
          ),
        );
      const total = titles.reduce(
        (sum, title) => sum.add(title.valor),
        new Prisma.Decimal(0),
      );
      const paid = titles.reduce(
        (sum, title) => sum.add(title.valorPago ?? 0),
        new Prisma.Decimal(0),
      );
      const derived = paymentStatus(
        financialProjection(total, paid).statusFinanceiro,
      );
      if (statusPagamento !== derived || venda.statusPagamento !== derived)
        throw new ConflictException(
          'Status derivado do financeiro. Registre a baixa pelo fluxo de pagamento.',
        );
      return venda;
    });
  }

  async atualizarStatus(id: string, status: StatusVenda, version?: VersaoEsperadaDto, http?: HttpMutationContext): Promise<Venda> {
    if (status === StatusVenda.CANCELADA)
      throw new ConflictException(
        'Use o fluxo oficial de cancelamento da venda',
      );
    return stockTransaction(this.prisma, async (tx) => {
      if (http?.requireVersion) await assertExpectedVersion(tx, 'VENDA', id, version);
      const venda = await tx.venda.findUnique({
        where: {
          id,
        },
      });

      if (!venda) {
        throw new NotFoundException('Venda não encontrada');
      }

      if (venda.status === StatusVenda.CANCELADA) {
        throw new ConflictException('Venda cancelada não pode mudar de status');
      }

      if (
        !venda.clienteId &&
        (status === StatusVenda.FATURADA || status === StatusVenda.ENTREGUE)
      ) {
        throw new BadRequestException(
          'Vincule um cliente à venda antes de faturar ou entregar',
        );
      }

      if (status !== venda.status) requireAuditReason();
      return tx.venda.update({
        where: {
          id,
        },

        data: {
          status,
        },
      });
    });
  }

  ////////////////////////////////////////////////////////////
  // CANCELAR
  ////////////////////////////////////////////////////////////

  async cancelarVenda(
    id: string,
    motivo?: string,
    version?: VersaoEsperadaDto,
    http?: HttpMutationContext,
    intent?: CreationIntent,
    decisao: { retorno?: RetornoEstoque; saldo?: SaldoFinanceiro } = {},
  ): Promise<Venda> {
    if (intent && !motivo?.trim()) throw new BadRequestException('Informe o motivo do cancelamento.');
    return withOperationalIntention(this.prisma, auditContext.getStore()?.atorId ?? '', TipoIntencaoOperacional.VENDA_CANCELAR, {id,motivo,version,retorno:decisao.retorno,saldo:decisao.saldo}, intent ? {...intent,contexto:'Venda:'+id} : undefined, async (tx) => {
      if (http?.requireVersion) await assertExpectedVersion(tx, 'VENDA', id, version);
      const venda = await tx.venda.findUnique({
        where: {
          id,
        },
      });

      if (!venda) {
        throw new NotFoundException('Venda não encontrada');
      }

      if (venda.status === StatusVenda.CANCELADA) {
        throw new BadRequestException('Venda já cancelada');
      }

      const titles = await tx.transacao.findMany({
        where: { vendaId: id },
        include: { pagamentos: true },
      });
      const comPagamento = titles.some((title) => title.pagamentos.length > 0 || new Prisma.Decimal(title.valorPago ?? 0).gt(0));
      const emAcordo = titles.some((title) => title.substituidaPorAcordoId !== null || title.acordoOrigemId !== null);
      // Compatibilidade: chamadas antigas sem decisão só continuam válidas quando não há caixa a preservar.
      const legado = decisao.retorno === undefined && decisao.saldo === undefined;
      if (comPagamento) await assertAdminActor(tx, 'Cancelar uma venda com recebimento exige perfil administrativo.');
      if (legado && comPagamento)
        throw new BadRequestException('Informe o destino da mercadoria e do saldo financeiro para cancelar uma venda com recebimento.');
      const retorno = decisao.retorno ?? RetornoEstoque.RETORNAR;
      const saldo = emAcordo ? SaldoFinanceiro.MANTER : decisao.saldo ?? SaldoFinanceiro.ENCERRAR;
      if (emAcordo && decisao.saldo === SaldoFinanceiro.ENCERRAR)
        throw new ConflictException('O saldo desta venda pertence a um acordo financeiro e permanece no acordo. Escolha manter o saldo.');
      for (const title of titles) {
        if (title.statusFinanceiro !== StatusFinanceiro.CANCELADO && !title.substituidaPorAcordoId)
          assertFinancialConsistency(title, somaPagamentos(title));
      }
      if (retorno === RetornoEstoque.RETORNAR && venda.compraOrigemId) {
        const origin = await tx.compra.findUniqueOrThrow({ where: { id: venda.compraOrigemId } });
        const before = await originBalance(tx, origin);
        assertStockTransition(before, before.add(venda.pesoBruto), 'da origem');
      }
      const vendaCancelada = await tx.venda.update({
        where: {
          id,
        },

        data: {
          status: StatusVenda.CANCELADA,

          canceladoEm: new Date(),

          motivoCancelamento: motivo?.trim() || 'Cancelamento manual',

          cancelamentoSemRetorno: retorno === RetornoEstoque.NAO_RETORNAR,
        },
      });

      if (legado) {
        // Sem recebimento: mantém o desfecho original (título cancelado, nada a cobrar).
        await tx.transacao.updateMany({
          where: {
            vendaId: venda.id,
          },

          data: {
            descricao: `CANCELADA - ${venda.numeroPedido}`,
            statusFinanceiro: StatusFinanceiro.CANCELADO,
            valorPago: new Prisma.Decimal(0),
            valorRestante: new Prisma.Decimal(0),
          },
        });
      } else {
        for (const title of titles) {
          if (saldo === SaldoFinanceiro.ENCERRAR && title.statusFinanceiro !== StatusFinanceiro.CANCELADO && new Prisma.Decimal(title.valorRestante ?? 0).gt(0))
            await baixarSaldoTitulo(tx, title, motivo?.trim() ?? 'Cancelamento');
        }
      }

      return http?.requireVersion ? tx.venda.findUniqueOrThrow({ where: { id } }) : vendaCancelada;
    }, async () => ({}));
  }
}
