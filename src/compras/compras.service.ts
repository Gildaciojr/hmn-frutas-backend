import { filtroDeVisao } from '../common/utils/arquivo-operacao';
import { requireAuditReason } from '../gestao/audit-context';
import { assertAdminActor, somaPagamentos } from '../common/utils/gestao-saldo';
import { DuplicateDocumentRejection } from '../common/utils/intention-rejection';
import { originAvailability } from '../common/utils/stock-transaction';
import { DocumentKind, reserveDocumentNumber } from '../common/utils/document-number';
import { createWithIntention, type CreationIntent } from '../common/utils/operational-intention';
import { TipoIntencaoOperacional } from '@prisma/client';
import { aplicarDesconto, descontoInformado } from '../common/utils/desconto-financeiro';
import { assertExpectedVersion, type HttpMutationContext } from '../common/utils/operational-version';
import { q2 } from '../common/utils/money-q2';
import { assertStockTransition, originBalance, stockTransaction } from '../common/utils/stock-transaction';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  Compra,
  ModeloCaminhao,
  Prisma,
  StatusCompra,
  TipoDescontoCompra,
} from '@prisma/client';

import {
  assertFinancialConsistency,
  financialProjection,
} from '../financeiro/financial-state';
import { PrismaService } from '../prisma/prisma.service';

import { CreateCompraDto } from './dto/create-compra.dto';

import { SearchCompraDto } from './dto/search-compra.dto';

import { UpdateCompraDto } from './dto/update-compra.dto';
import { commercialValue, ConfirmacaoComercial } from '../common/utils/commercial-confirmation';
import { assertDerivedValue, assertFiniteValue, assertFruitCount, assertMoney, assertPrice, assertNumericFields, assertDecimalInputs } from '../common/utils/operational-values';
import {
  getOperationalDateRange,
  parseOperationalDate,
} from '../common/utils/report-period';

type SearchCompraItem = Prisma.CompraGetPayload<{
  include: {
    cliente: true;
    fornecedor: true;
    fazendaFornecedor: true;
    transacoes: true;
  };
}>;

export interface ComprasReportSummary {
  operacoes: number;
  kgLiquido: number;
  valorLiquido: number;
  precoComercialMedioKg: number;
  ticketMedioLiquido: number;
}

export interface ComprasReportResponse {
  items: SearchCompraItem[];
  summary: ComprasReportSummary;
  pagination: {
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
}

@Injectable()
export class ComprasService {
  constructor(private readonly prisma: PrismaService) {}

  //////////////////////////////////////////////////
  // CREATE
  //////////////////////////////////////////////////

  async create(
    data: CreateCompraDto,
    usuario: {
      id: string;
      nome: string;
    },
      intent?: CreationIntent,
  ): Promise<Compra> {
    return createWithIntention(this.prisma, usuario.id, TipoIntencaoOperacional.COMPRA_CRIAR, data, intent, async (tx): Promise<Compra> => {
      const compra = await this.createInTransaction(tx, data, usuario);
      return intent ? tx.compra.findUniqueOrThrow({ where: { id: compra.id } }) : compra;
    });
  }

  /** Regras da compra dentro de uma transação já aberta (compra avulsa ou compra com venda). */
  async createInTransaction(
    tx: Prisma.TransactionClient,
    data: CreateCompraDto,
    usuario: { id: string; nome: string },
  ): Promise<Compra> {
      //////////////////////////////////////////////////
      // CLIENTE
      //////////////////////////////////////////////////

      const cliente = data.clienteId
        ? await tx.cliente.findUnique({
            where: {
              id: data.clienteId,
            },
          })
        : null;

      if (data.clienteId && !cliente) {
        throw new NotFoundException('Cliente não encontrado');
      }

      //////////////////////////////////////////////////
      // FORNECEDOR
      //////////////////////////////////////////////////

      const fornecedor = data.fornecedorId
        ? await tx.fornecedor.findUnique({
            where: {
              id: data.fornecedorId,
            },
          })
        : null;

      if (data.fornecedorId && !fornecedor) {
        throw new NotFoundException('Fornecedor não encontrado');
      }

      //////////////////////////////////////////////////
      // REGRA
      //////////////////////////////////////////////////
      if (!fornecedor) {
        throw new BadRequestException('É necessário informar o fornecedor');
      }

      if (!data.fazendaFornecedorId) {
        throw new BadRequestException('Fazenda é obrigatória');
      }

      //////////////////////////////////////////////////
      // FAZENDA
      //////////////////////////////////////////////////

      const fazendaFornecedor = data.fazendaFornecedorId
        ? await tx.fazendaFornecedor.findUnique({
            where: {
              id: data.fazendaFornecedorId,
            },
          })
        : null;

      if (data.fazendaFornecedorId && !fazendaFornecedor) {
        throw new NotFoundException('Fazenda do fornecedor não encontrada');
      }

      if (
        fornecedor &&
        fazendaFornecedor &&
        fazendaFornecedor.fornecedorId !== fornecedor.id
      ) {
        throw new BadRequestException(
          'A fazenda informada não pertence ao fornecedor selecionado',
        );
      }

      //////////////////////////////////////////////////
      // VALIDAÇÕES
      //////////////////////////////////////////////////

      if (fornecedor.ativo === false || fazendaFornecedor?.ativo === false || cliente?.ativo === false) throw new BadRequestException('Cadastro inativo não pode ser utilizado em nova compra.');
      this.validarCompra(data);

      //////////////////////////////////////////////////
      // MÉDIA
      //////////////////////////////////////////////////

      const mediaFruta = this.calcularMediaFruta(data.kgBruto, data.quantidadeFrutas);
      assertDerivedValue(data.mediaFruta, mediaFruta, 'Média da fruta');

      //////////////////////////////////////////////////
      // DESCONTO
      //////////////////////////////////////////////////

      const descontoKgCalculado =
        this.calcularDescontoKg({
              tipoDesconto: data.tipoDesconto,

              modeloCaminhao: data.modeloCaminhao,

              kgBruto: data.kgBruto,

              descontoPercentual: data.descontoPercentualAplicado,

              descontoKgManual: data.descontoKgManual,
            });

      assertDerivedValue(data.descontoKgCalculado, descontoKgCalculado, 'Desconto calculado');

      //////////////////////////////////////////////////
      // PESO LÍQUIDO
      //////////////////////////////////////////////////

      const kgLiquido = this.calcularPesoLiquido(data.kgBruto, descontoKgCalculado);
      assertDerivedValue(data.kgLiquido, kgLiquido, 'Peso líquido');

      //////////////////////////////////////////////////
      // PREÇO KG
      //////////////////////////////////////////////////

      const precoKg = new Prisma.Decimal(data.precoKg);

      //////////////////////////////////////////////////
      // TOTAL BRUTO
      //////////////////////////////////////////////////

      const totalBruto = this.calcularTotalBruto(kgLiquido, precoKg);
      assertDerivedValue(data.totalBruto, totalBruto, 'Total bruto', true);

      //////////////////////////////////////////////////
      // DESPESAS
      //////////////////////////////////////////////////

      const despesas = new Prisma.Decimal(data.despesas ?? 0);

      //////////////////////////////////////////////////
      // VALOR TOTAL
      //////////////////////////////////////////////////

      // ICMS/outros informado é descontado do valor devido ao fornecedor.
      const icms = new Prisma.Decimal(data.icmsOutros ?? 0);

      const desconto = descontoInformado(data.descontoFinanceiro);
      const valorComercial = commercialValue({
        confirmation: data.confirmacaoComercial,
        calculated: totalBruto.sub(despesas).sub(icms),
        supplied: data.valorTotal,
        changed: false,
        legacyCreationNegotiation: true,
      });
      const valorTotal = aplicarDesconto(valorComercial, desconto);

      assertPrice(precoKg);
      assertMoney(totalBruto, 'Total bruto', true);
      assertMoney(despesas, 'Despesas');
      assertMoney(valorTotal, 'Valor final', true);

      //////////////////////////////////////////////////
      // COMPRA
      //////////////////////////////////////////////////
      const numeroFolhaManual = this.normalizarNumeroFolha(data.numeroFolha);

      const numeroFolha =
        numeroFolhaManual !== null
          ? await reserveDocumentNumber(tx, DocumentKind.FOLHA, numeroFolhaManual)
          : await this.gerarProximoNumeroFolha(tx);

      await this.validarNumeroFolhaDisponivel(tx, numeroFolha);

      const compra = await tx.compra.create({
        data: {
          ////////////////////////////////////////////////
          // RELAÇÃO
          ////////////////////////////////////////////////

          clienteId: data.clienteId ?? null,

          fornecedorId: data.fornecedorId ?? null,

          fazendaFornecedorId: data.fazendaFornecedorId ?? null,

          ////////////////////////////////////////////////
          // SNAPSHOT PRODUTOR
          ////////////////////////////////////////////////

          clienteNomeSnapshot: fornecedor.nome,

          clienteTelefoneSnapshot: fornecedor.telefone ?? null,

          clienteDocumentoSnapshot: null,

          clienteEnderecoSnapshot: null,

          ////////////////////////////////////////////////
          // STATUS
          ////////////////////////////////////////////////

          status: 'FECHADA',

          ////////////////////////////////////////////////
          // IDENTIFICAÇÃO
          ////////////////////////////////////////////////

          safra: data.safra,

          dataCompra: parseOperationalDate(data.dataCompra),

          modeloCaminhao: data.modeloCaminhao,

          placa: data.placa.trim().toUpperCase(),

          numeroFolha,

          ////////////////////////////////////////////////
          // CONTROLE INTERNO HMN
          ////////////////////////////////////////////////

          controleInterno: data.controleInterno ?? false,

          qualidadeFruta: data.qualidadeFruta ?? null,

          cargueiro: data.cargueiro?.trim() || null,

          motoristaNome: data.motoristaNome?.trim() || null,

          motoristaTelefone: data.motoristaTelefone?.trim() || null,

          icmsOutros:
            data.icmsOutros !== undefined
              ? new Prisma.Decimal(data.icmsOutros)
              : null,

          ////////////////////////////////////////////////
          // PESAGEM
          ////////////////////////////////////////////////

          // ============================================
          // ESTOQUE REAL
          // ============================================

          kgBruto: data.kgBruto,

          // ============================================
          // FRUTAS
          // ============================================

          quantidadeFrutas: data.quantidadeFrutas,

          mediaFruta,

          ////////////////////////////////////////////////
          // DESCONTO
          ////////////////////////////////////////////////

          tipoDesconto: data.tipoDesconto,

          descontoPercentualAplicado: data.descontoPercentualAplicado,

          descontoKgManual: data.descontoKgManual,

          descontoKgCalculado,

          ////////////////////////////////////////////////
          // COMPATIBILIDADE
          ////////////////////////////////////////////////

          kgDescontado: descontoKgCalculado,

          kgLiquido,

          ////////////////////////////////////////////////
          // FINANCEIRO
          ////////////////////////////////////////////////

          precoKg,

          totalBruto,

          despesas,

          valorTotal,

          descontoFinanceiro: desconto.gt(0) ? desconto : null,

          icmsNoCalculo: true,

          ////////////////////////////////////////////////
          // LEGADO
          ////////////////////////////////////////////////

          caminhoes: data.caminhoes ?? 1,

          descontoKg: data.descontoKgManual,

          descontoValor: data.despesas,

          ////////////////////////////////////////////////
          // AUDITORIA
          ///////////////////////////////////////////////

          usuarioResponsavelId: usuario.id,

          usuarioResponsavelNome: usuario.nome,

          ////////////////////////////////////////////////
          // OBSERVAÇÕES
          ////////////////////////////////////////////////

          observacoes: data.observacoes,
        },
      }).catch((error: unknown): never => {
        this.lancarErroNumeroFolhaDuplicadoSeNecessario(error);

        throw error;
      });

      //////////////////////////////////////////////////
      // TRANSAÇÃO FINANCEIRA
      //////////////////////////////////////////////////

      await tx.transacao.create({
        data: {
          //////////////////////////////////////////////////////
          // TIPO
          //////////////////////////////////////////////////////

          tipo: 'SAIDA',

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

          clienteId: data.clienteId ?? null,

          fornecedorId: data.fornecedorId ?? null,

          compraId: compra.id,

          //////////////////////////////////////////////////////
          // DESCRIÇÃO
          //////////////////////////////////////////////////////

          descricao: `Compra Nº ${numeroFolha}`,

          //////////////////////////////////////////////////////
          // VENCIMENTO
          //////////////////////////////////////////////////////

          vencimento: data.vencimento == null ? null : parseOperationalDate(data.vencimento),
        },
      });

      return compra;
  }

  async update(id: string, data: UpdateCompraDto, http?: HttpMutationContext): Promise<Compra> {
    this.validarNumeros(data);
    return stockTransaction(this.prisma, async (tx): Promise<Compra> => {
      if (http?.requireVersion) await assertExpectedVersion(tx, 'COMPRA', id, data.versaoEsperada);
      const compra = await tx.compra.findUnique({
        where: {
          id,
        },

        include: {
          transacoes: {
            include: {
              pagamentos: true,
            },
          },
        },
      });

      if (!compra) {
        throw new NotFoundException('Compra não encontrada');
      }

      if (compra.transacoes.length !== 1) {
        throw new BadRequestException(
          'Estrutura financeira da compra inválida',
        );
      }

      const transacao = compra.transacoes[0];
      if (compra.transacoes.some((t) => t.substituidaPorAcordoId)) throw new ConflictException('Operação vinculada a acordo consolidado. A edição não pode alterar seus títulos.');

      if (!transacao) {
        throw new BadRequestException(
          'Transação financeira da compra não encontrada',
        );
      }

      if (compra.status !== 'FECHADA') {
        throw new BadRequestException(
          'Somente compras fechadas podem ser editadas',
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
        await assertAdminActor(tx, 'Corrigir uma compra com pagamento exige perfil administrativo.');
        requireAuditReason();
      }

      const fornecedorId =
        data.fornecedorId ?? compra.fornecedorId ?? undefined;

      if (!fornecedorId) {
        throw new BadRequestException('Fornecedor é obrigatório');
      }

      const fornecedor = await tx.fornecedor.findUnique({
        where: {
          id: fornecedorId,
        },
      });

      if (!fornecedor) {
        throw new NotFoundException('Fornecedor não encontrado');
      }

      if (fornecedor.ativo === false && fornecedorId !== compra.fornecedorId) throw new BadRequestException('Novo fornecedor está inativo.');
      const fazendaFornecedorId =
        data.fazendaFornecedorId ?? compra.fazendaFornecedorId ?? undefined;

      if (!fazendaFornecedorId) {
        throw new BadRequestException('Fazenda é obrigatória');
      }

      const fazendaFornecedor = await tx.fazendaFornecedor.findUnique({
        where: {
          id: fazendaFornecedorId,
        },
      });

      if (!fazendaFornecedor) {
        throw new NotFoundException('Fazenda não encontrada');
      }

      if (fazendaFornecedor.fornecedorId !== fornecedor.id) {
        throw new BadRequestException(
          'A fazenda não pertence ao fornecedor informado',
        );
      }

      const kgBruto = data.kgBruto ?? compra.kgBruto;

      const quantidadeFrutas = data.quantidadeFrutas ?? compra.quantidadeFrutas;

      const modeloCaminhao = data.modeloCaminhao ?? compra.modeloCaminhao;

      const tipoDesconto = data.tipoDesconto ?? compra.tipoDesconto;

      const descontoPercentualAplicado =
        data.descontoPercentualAplicado ??
        compra.descontoPercentualAplicado ??
        undefined;

      const descontoKgManual =
        data.descontoKgManual ?? compra.descontoKgManual ?? undefined;

      const precoKg = new Prisma.Decimal(
        data.precoKg ?? compra.precoKg,
      );

      const despesas = new Prisma.Decimal(
        data.despesas ?? compra.despesas,
      );

      if (
        tipoDesconto === TipoDescontoCompra.PERCENTUAL &&
        (descontoPercentualAplicado === undefined ||
          descontoPercentualAplicado < 0 ||
          descontoPercentualAplicado > 100)
      ) {
        throw new BadRequestException('Percentual de desconto inválido');
      }

      if (
        tipoDesconto === TipoDescontoCompra.MANUAL_KG &&
        (descontoKgManual === undefined || descontoKgManual <= 0)
      ) {
        throw new BadRequestException('Desconto manual inválido');
      }

      if (kgBruto <= 0) {
        throw new BadRequestException('KG bruto inválido');
      }

      if (quantidadeFrutas <= 0) {
        throw new BadRequestException('Quantidade de frutas inválida');
      }

      if (precoKg.lte(0)) {
        throw new BadRequestException('Preço por KG inválido');
      }

      if (despesas.lt(0)) {
        throw new BadRequestException('Despesas inválidas');
      }

      assertFiniteValue(kgBruto, 'KG bruto');
      assertFruitCount(quantidadeFrutas);
      assertPrice(precoKg);
      assertMoney(despesas, 'Despesas');

      if (kgBruto !== compra.kgBruto) {
        const before = await originBalance(tx, compra);
        assertStockTransition(before, before.add(kgBruto).sub(compra.kgBruto), 'da origem');
      }

      const baseAlterada = kgBruto !== compra.kgBruto ||
        quantidadeFrutas !== compra.quantidadeFrutas ||
        modeloCaminhao !== compra.modeloCaminhao || tipoDesconto !== compra.tipoDesconto ||
        descontoPercentualAplicado !== (compra.descontoPercentualAplicado ?? undefined) ||
        descontoKgManual !== (compra.descontoKgManual ?? undefined) ||
        !precoKg.eq(compra.precoKg) || !despesas.eq(compra.despesas);

      const auxiliaresAlterados = data.icmsOutros !== undefined && !new Prisma.Decimal(data.icmsOutros).eq(compra.icmsOutros ?? 0);
      const recalcular = baseAlterada || data.confirmacaoComercial === ConfirmacaoComercial.RECALCULAR;
      const descontoAnterior = new Prisma.Decimal(compra.descontoFinanceiro ?? 0);
      const desconto = descontoInformado(data.descontoFinanceiro, compra.descontoFinanceiro);
      const descontoAlterado = !desconto.eq(descontoAnterior);
      // Tela sem o campo mostra o valor já com desconto: negociar por ela descontaria duas vezes.
      if (data.confirmacaoComercial === ConfirmacaoComercial.NEGOCIAR && descontoAnterior.gt(0) && data.descontoFinanceiro === undefined) {
        throw new ConflictException({ code: 'TELA_DESATUALIZADA', message: 'Esta compra tem desconto e a tela está desatualizada. Atualize a página e edite novamente. Nada foi gravado.' });
      }
      const alteracaoFinanceira = baseAlterada || auxiliaresAlterados || descontoAlterado || data.confirmacaoComercial !== undefined;
      if (alteracaoFinanceira && !transacao.valor.eq(compra.valorTotal)) {
        throw new ConflictException('Divergência entre compra e título. Conciliação individual autorizada necessária antes de alterar valores.');
      }
      const vencimento = data.vencimento === undefined ? transacao.vencimento
        : data.vencimento === null ? null : parseOperationalDate(data.vencimento);
      const vencimentoAlterado = data.vencimento !== undefined &&
        (vencimento?.getTime() ?? null) !== (transacao.vencimento?.getTime() ?? null);
      const dataCompraAlterada = data.dataCompra !== undefined && data.dataCompra.slice(0, 10) !== compra.dataCompra.toISOString().slice(0, 10);

      const mediaFruta = recalcular
        ? this.calcularMediaFruta(kgBruto, quantidadeFrutas) : compra.mediaFruta;

      const descontoKgCalculado = recalcular ? this.calcularDescontoKg({
        tipoDesconto,
        modeloCaminhao,
        kgBruto,
        descontoPercentual: descontoPercentualAplicado,
        descontoKgManual,
      }) : compra.descontoKgCalculado;

      const kgLiquido = recalcular
        ? this.calcularPesoLiquido(kgBruto, descontoKgCalculado) : compra.kgLiquido;

      const totalBruto = recalcular
        ? this.calcularTotalBruto(kgLiquido, precoKg) : compra.totalBruto;

      // Registros antigos mantêm a fórmula original enquanto o ICMS não for informado de novo.
      const aplicaIcms = compra.icmsNoCalculo || auxiliaresAlterados;
      const icms = new Prisma.Decimal(aplicaIcms ? data.icmsOutros ?? compra.icmsOutros ?? 0 : 0);

      // O valor comercial (antes do desconto) é o que se mantém, recalcula ou negocia.
      const valorComercial = commercialValue({
        confirmation: data.confirmacaoComercial,
        previous: compra.valorTotal.add(descontoAnterior),
        calculated: totalBruto.sub(despesas).sub(icms),
        supplied: data.valorTotal,
        changed: baseAlterada || auxiliaresAlterados,
      });
      const valorTotal = aplicarDesconto(valorComercial, desconto);
      if (descontoAlterado) requireAuditReason();
      assertDerivedValue(data.mediaFruta, mediaFruta, 'Média da fruta');
      assertDerivedValue(data.descontoKgCalculado, descontoKgCalculado, 'Desconto calculado');
      assertDerivedValue(data.kgLiquido, kgLiquido, 'Peso líquido');
      assertDerivedValue(data.totalBruto, totalBruto, 'Total bruto', true);
      assertMoney(totalBruto, 'Total bruto', true);
      assertMoney(valorTotal, 'Valor final', true);
      const valorMuda = alteracaoFinanceira && !valorTotal.eq(transacao.valor);
      if (valorMuda && new Prisma.Decimal(transacao.valorBaixado ?? 0).gt(0))
        throw new ConflictException('O saldo desta compra já foi encerrado. Alterar o valor exige reabertura formal, que ainda não está habilitada.');
      if (valorMuda && comPagamento && data.confirmarComPagamentos !== true)
        throw new ConflictException({ code: 'CONFIRMACAO_PAGAMENTOS', message: 'Esta compra já recebeu pagamentos. Confirme a correção para recalcular o saldo sem alterar o caixa.' });
      if (comPagamento && fornecedorId !== compra.fornecedorId && data.confirmarTitularidade !== true)
        throw new ConflictException({ code: 'CONFIRMACAO_TITULARIDADE', message: 'Esta compra já recebeu pagamentos. Trocar o fornecedor move o título e o saldo para o novo fornecedor; os pagamentos permanecem registrados com o fornecedor original. Confirme a troca de titularidade.' });
      const projecao = financialProjection(valorTotal, pagosTitulo, new Prisma.Decimal(transacao.valorBaixado ?? 0));

      const numeroFolha =
        data.numeroFolha !== undefined
          ? this.normalizarNumeroFolha(data.numeroFolha)
          : compra.numeroFolha;

      if (numeroFolha) {
        await this.validarNumeroFolhaDisponivel(tx, numeroFolha, compra.id);
      }

      const numeroFolhaAlterado =
        data.numeroFolha !== undefined && numeroFolha !== compra.numeroFolha;

      if (fornecedor.ativo === false && fazendaFornecedorId !== compra.fazendaFornecedorId) throw new BadRequestException('Fornecedor original inativo: preserve a fazenda histórica.');
      if (fazendaFornecedor?.ativo === false && fazendaFornecedorId !== compra.fazendaFornecedorId) throw new BadRequestException('Nova fazenda está inativa.');
      if (vencimentoAlterado || dataCompraAlterada || fornecedorId !== compra.fornecedorId || fazendaFornecedorId !== compra.fazendaFornecedorId || numeroFolhaAlterado) requireAuditReason();
      const compraAtualizada = await tx.compra.update({
        where: {
          id,
        },

        data: {
          clienteId: data.clienteId ?? compra.clienteId,

          fornecedorId,

          fazendaFornecedorId,

          clienteNomeSnapshot: fornecedor.nome,

          clienteTelefoneSnapshot: fornecedor.telefone ?? null,

          safra: data.safra ?? compra.safra,

          dataCompra: dataCompraAlterada && data.dataCompra
            ? new Date(data.dataCompra)
            : compra.dataCompra,

          modeloCaminhao,

          placa: data.placa?.trim().toUpperCase() ?? compra.placa,

          numeroFolha,

          ////////////////////////////////////////////////
          // CONTROLE INTERNO HMN
          ////////////////////////////////////////////////

          controleInterno: data.controleInterno ?? compra.controleInterno,

          qualidadeFruta: data.qualidadeFruta ?? compra.qualidadeFruta,

          cargueiro: data.cargueiro ?? compra.cargueiro,

          motoristaNome: data.motoristaNome ?? compra.motoristaNome,

          motoristaTelefone: data.motoristaTelefone ?? compra.motoristaTelefone,

          icmsOutros:
            data.icmsOutros !== undefined
              ? new Prisma.Decimal(data.icmsOutros)
              : compra.icmsOutros,

          kgBruto,

          quantidadeFrutas,

          mediaFruta,

          tipoDesconto,

          descontoPercentualAplicado,

          descontoKgManual,

          descontoKgCalculado,

          kgDescontado: recalcular ? descontoKgCalculado : compra.kgDescontado,

          kgLiquido,

          precoKg,

          totalBruto,

          despesas,

          valorTotal,

          icmsNoCalculo: aplicaIcms,

          descontoFinanceiro: desconto.gt(0) ? desconto : null,

          caminhoes: data.caminhoes ?? compra.caminhoes,

          descontoKg: recalcular ? descontoKgManual : compra.descontoKg,

          descontoValor: recalcular ? Number(despesas) : compra.descontoValor,

          observacoes: data.observacoes ?? compra.observacoes,
        },
      }).catch((error: unknown): never => {
        this.lancarErroNumeroFolhaDuplicadoSeNecessario(error);

        throw error;
      });

      if (alteracaoFinanceira || vencimentoAlterado || numeroFolhaAlterado ||
        fornecedorId !== compra.fornecedorId || (data.clienteId ?? compra.clienteId) !== compra.clienteId) await tx.transacao.update({
        where: {
          id: transacao.id,
        },

        data: {
          ...(alteracaoFinanceira
            ? {
                valor: valorTotal,
                valorOriginal: transacao.valorOriginal ?? transacao.valor,
                valorPago: projecao.valorPago,
                valorRestante: projecao.valorRestante,
                valorExcedente: projecao.valorExcedente,
                statusFinanceiro: projecao.statusFinanceiro,
              }
            : {}),

          fornecedorId,

          clienteId: data.clienteId ?? compra.clienteId,

          ...(vencimentoAlterado ? { vencimento } : {}),

          descricao: numeroFolhaAlterado
            ? `Compra Nº ${numeroFolha}`
            : transacao.descricao,
        },
      });

      return http?.requireVersion ? tx.compra.findUniqueOrThrow({ where: { id } }) : compraAtualizada;
    });
  }

  //////////////////////////////////////////////////
  // FIND ALL
  //////////////////////////////////////////////////

  findAll(): Promise<
    Prisma.CompraGetPayload<{
      include: {
        cliente: true;

        fornecedor: true;

        fazendaFornecedor: true;

        transacoes: true;
      };
    }>[]
  > {
    return this.prisma.compra.findMany({
      include: {
        cliente: true,

        fornecedor: true,

        fazendaFornecedor: true,

        transacoes: true,
      },

      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  //////////////////////////////////////////////////
  // FIND ONE
  //////////////////////////////////////////////////

  async findOne(id: string): Promise<
    Prisma.CompraGetPayload<{
      include: {
        cliente: true;

        fornecedor: true;

        fazendaFornecedor: true;

        transacoes: true;
      };
    }>
  > {
    const compra = await this.prisma.compra.findUnique({
      where: {
        id,
      },

      include: {
        cliente: true,

        fornecedor: true,

        fazendaFornecedor: true,

        transacoes: true,
      },
    });

    if (!compra) {
      throw new NotFoundException('Compra não encontrada');
    }

    return compra;
  }

  //////////////////////////////////////////////////
  // FIND CLIENTE
  //////////////////////////////////////////////////

  findByCliente(clienteId: string): Promise<
    Prisma.CompraGetPayload<{
      include: {
        cliente: true;

        fornecedor: true;

        fazendaFornecedor: true;

        transacoes: true;
      };
    }>[]
  > {
    return this.prisma.compra.findMany({
      where: {
        clienteId,
      },

      include: {
        cliente: true,

        fornecedor: true,

        fazendaFornecedor: true,

        transacoes: true,
      },

      orderBy: {
        dataCompra: 'desc',
      },
    });
  }

  //////////////////////////////////////////////////
  // FIND FORNECEDOR
  //////////////////////////////////////////////////

  findByFornecedor(fornecedorId: string): Promise<
    Prisma.CompraGetPayload<{
      include: {
        cliente: true;

        fornecedor: true;

        fazendaFornecedor: true;

        transacoes: true;
      };
    }>[]
  > {
    return this.prisma.compra.findMany({
      where: {
        fornecedorId,
      },

      include: {
        cliente: true,

        fornecedor: true,

        fazendaFornecedor: true,

        transacoes: true,
      },

      orderBy: {
        dataCompra: 'desc',
      },
    });
  }

  //////////////////////////////////////////////////
  // ORIGEM VENDA POR PLACA
  //////////////////////////////////////////////////

  async buscarOrigemPorPlaca(placa: string) {
    const placaNormalizada = placa
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');

    if (placaNormalizada.length < 3) {
      return [];
    }

    return this.prisma.$transaction(async tx => {
    const origins = await tx.compra.findMany({
      where: {
        status: 'FECHADA',

        placa: {
          contains: placaNormalizada,
          mode: 'insensitive',
        },
      },

      select: {
        id: true,

        numeroFolha: true,

        placa: true,

        modeloCaminhao: true,

        motoristaNome: true,

        motoristaTelefone: true,

        kgBruto: true,

        descontoKgCalculado: true,

        quantidadeFrutas: true,

        mediaFruta: true,

        dataCompra: true,

        status: true,
      },

      orderBy: {
        dataCompra: 'desc',
      },

      take: 10,
    });
    return originAvailability(tx, origins);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  }

  //////////////////////////////////////////////////
  // SEARCH
  //////////////////////////////////////////////////

  async search(
    filters: SearchCompraDto,
  ): Promise<SearchCompraItem[] | ComprasReportResponse> {
    const where: Prisma.CompraWhereInput = {};

    //////////////////////////////////////////////////
    // FORNECEDOR
    //////////////////////////////////////////////////

    if (filters.fornecedorId) {
      where.fornecedorId = filters.fornecedorId;
    } else if (filters.fornecedor?.trim()) {
      where.fornecedor = {
        nome: {
          contains: filters.fornecedor.trim(),
        },
      };
    }

    //////////////////////////////////////////////////
    // FAZENDA
    //////////////////////////////////////////////////

    if (filters.fazendaId) {
      where.fazendaFornecedorId = filters.fazendaId;
    } else if (filters.fazenda?.trim()) {
      where.fazendaFornecedor = {
        nome: {
          contains: filters.fazenda.trim(),
        },
      };
    }

    //////////////////////////////////////////////////
    // PLACA
    //////////////////////////////////////////////////

    if (filters.placa?.trim()) {
      where.placa = {
        contains: filters.placa.trim(),
      };
    }

    //////////////////////////////////////////////////
    // NÚMERO FOLHA
    //////////////////////////////////////////////////

    if (filters.numeroFolha?.trim()) {
      where.numeroFolha = {
        contains: filters.numeroFolha.trim(),
      };
    }

    //////////////////////////////////////////////////
    // STATUS
    //////////////////////////////////////////////////

    where.status = filters.status ?? { not: StatusCompra.CANCELADA };
    // Visão operacional (ativas, canceladas, arquivadas, todas): só muda a visibilidade na lista.
    const visao = await filtroDeVisao(
      this.prisma,
      'ArquivoCompra',
      filters.visao,
      StatusCompra.CANCELADA,
    );
    if (visao.id) where.id = visao.id;
    if (filters.visao) {
      if (filters.status) where.status = filters.status;
      else if (visao.status)
        where.status = visao.status as Prisma.CompraWhereInput['status'];
      else delete where.status;
    }

    //////////////////////////////////////////////////
    // PERÍODO
    //////////////////////////////////////////////////

    if (filters.dataInicio || filters.dataFim) {
      where.dataCompra = getOperationalDateRange(
        filters.dataInicio,
        filters.dataFim,
      );
    }

    const include = {
      cliente: true,
      fornecedor: true,
      fazendaFornecedor: true,
      transacoes: true,
    } satisfies Prisma.CompraInclude;
    const orderBy: Prisma.CompraOrderByWithRelationInput[] = [
      { dataCompra: 'desc' },
      { id: 'desc' },
    ];

    // Preserve the array contract for callers that do not request pagination.
    if (filters.page === undefined && filters.pageSize === undefined) {
      return this.prisma.compra.findMany({ where, include, orderBy });
    }

    const page = filters.page ?? 1;
    const pageSize = filters.pageSize ?? 25;
    return this.prisma.$transaction(
      async (tx) => {
        const [items, metrics] = await Promise.all([
          tx.compra.findMany({
            where,
            include,
            orderBy,
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
          tx.compra.findMany({
            where,
            select: { kgLiquido: true, precoKg: true, valorTotal: true },
          }),
        ]);
        let kg = new Prisma.Decimal(0);
        let valor = new Prisma.Decimal(0);
        let comercial = new Prisma.Decimal(0);
        for (const item of metrics) {
          kg = kg.add(item.kgLiquido);
          valor = valor.add(item.valorTotal);
          comercial = comercial.add(
            new Prisma.Decimal(item.kgLiquido).mul(item.precoKg),
          );
        }
        const total = metrics.length;
        return {
          items,
          summary: {
            operacoes: total,
            kgLiquido: kg.toNumber(),
            valorLiquido: valor.toNumber(),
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
  //////////////////////////////////////////////////
  // VALIDAR
  //////////////////////////////////////////////////
  private async gerarProximoNumeroFolha(
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    return reserveDocumentNumber(tx, DocumentKind.FOLHA);
  }

  private normalizarNumeroFolha(numeroFolha?: string | null): string | null {
    if (numeroFolha === undefined) {
      return null;
    }

    if (numeroFolha === null) {
      throw new BadRequestException('Número da folha inválido');
    }

    const numeroNormalizado = numeroFolha.trim();

    if (!numeroNormalizado) {
      throw new BadRequestException('Número da folha inválido');
    }

    if (!/^\d+$/.test(numeroNormalizado)) {
      throw new BadRequestException(
        'Número da folha deve conter somente números',
      );
    }

    return numeroNormalizado;
  }

  private async validarNumeroFolhaDisponivel(
    tx: Prisma.TransactionClient,
    numeroFolha: string,
    compraIdIgnorado?: string,
  ): Promise<void> {
    const where: Prisma.CompraWhereInput = {
      numeroFolha,
    };

    if (compraIdIgnorado) {
      where.id = {
        not: compraIdIgnorado,
      };
    }

    const compraExistente = await tx.compra.findFirst({
      where,

      select: {
        id: true,
      },
    });

    if (compraExistente) {
      throw new DuplicateDocumentRejection('Número da folha já existe');
    }
  }

  private lancarErroNumeroFolhaDuplicadoSeNecessario(error: unknown): void {
    if (!this.isErroUnicoNumeroFolha(error)) {
      return;
    }

    throw new DuplicateDocumentRejection('Número da folha já existe');
  }

  private isErroUnicoNumeroFolha(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
      return false;
    }

    if (error.code !== 'P2002') {
      return false;
    }

    const target = error.meta?.target;

    if (typeof target === 'string') {
      return target.includes('numeroFolha');
    }

    if (Array.isArray(target)) {
      return target.some((field: unknown): boolean => field === 'numeroFolha');
    }

    return false;
  }

  private validarCompra(data: CreateCompraDto): void {
    this.validarNumeros(data);
    assertFiniteValue(data.kgBruto, 'KG bruto');
    assertFruitCount(data.quantidadeFrutas);
    assertFiniteValue(data.precoKg, 'Preço por KG');
    if (data.kgBruto <= 0) {
      throw new BadRequestException('KG bruto inválido');
    }

    if (data.quantidadeFrutas <= 0) {
      throw new BadRequestException('Quantidade de frutas inválida');
    }

    if (data.precoKg <= 0) {
      throw new BadRequestException('Preço por KG inválido');
    }

    if ((data.despesas ?? 0) < 0) {
      throw new BadRequestException('Despesas inválidas');
    }

    if (!data.placa || data.placa.trim().length < 7) {
      throw new BadRequestException('Placa inválida');
    }

    //////////////////////////////////////////////////
    // PERCENTUAL
    //////////////////////////////////////////////////

    if (
      data.tipoDesconto === TipoDescontoCompra.PERCENTUAL &&
      (data.descontoPercentualAplicado === undefined ||
        data.descontoPercentualAplicado < 0 ||
        data.descontoPercentualAplicado > 100)
    ) {
      throw new BadRequestException('Percentual de desconto inválido');
    }

    //////////////////////////////////////////////////
    // MANUAL
    //////////////////////////////////////////////////

    if (
      data.tipoDesconto === TipoDescontoCompra.MANUAL_KG &&
      (data.descontoKgManual === undefined || data.descontoKgManual <= 0)
    ) {
      throw new BadRequestException('Desconto manual inválido');
    }
  }

  //////////////////////////////////////////////////
  // MÉDIA
  //////////////////////////////////////////////////

  private calcularMediaFruta(
    kgBruto: number,
    quantidadeFrutas: number,
  ): number {
    const media = kgBruto / quantidadeFrutas;

    return Math.floor(media * 10) / 10;
  }

  private validarNumeros(data: UpdateCompraDto): void {
    assertDecimalInputs(data, [
      { field: 'precoKg', precision: 10, minimum: 0.01 }, { field: 'icmsOutros', precision: 10, minimum: 0 },
      { field: 'totalBruto', precision: 12, minimum: 0 }, { field: 'despesas', precision: 12, minimum: 0 },
      { field: 'valorTotal', precision: 12, minimum: 0.01 }, { field: 'freteTotal', precision: 12, minimum: 0 },
    ]);
    assertNumericFields(data, ['kgBruto', 'quantidadeFrutas', 'mediaFruta', 'descontoPercentualAplicado',
      'descontoKgManual', 'descontoKgCalculado', 'kgLiquido', 'precoKg', 'totalBruto', 'despesas', 'valorTotal', 'icmsOutros']);
  }

  //////////////////////////////////////////////////
  // DESCONTO
  //////////////////////////////////////////////////

  private calcularDescontoKg(params: {
    tipoDesconto: TipoDescontoCompra;

    modeloCaminhao: ModeloCaminhao;

    kgBruto: number;

    descontoPercentual?: number;

    descontoKgManual?: number;
  }): number {
    if (params.descontoPercentual !== undefined) assertFiniteValue(params.descontoPercentual, 'Percentual');
    if (params.descontoKgManual !== undefined) assertFiniteValue(params.descontoKgManual, 'Desconto manual');
    //////////////////////////////////////////////////
    // MANUAL KG
    //////////////////////////////////////////////////

    if (params.tipoDesconto === TipoDescontoCompra.MANUAL_KG) {
      return Number((params.descontoKgManual ?? 0).toFixed(2));
    }

    //////////////////////////////////////////////////
    // PERCENTUAL
    //////////////////////////////////////////////////

    if (params.tipoDesconto === TipoDescontoCompra.PERCENTUAL) {
      const percentual = params.descontoPercentual ?? 0;

      return Number((params.kgBruto * (percentual / 100)).toFixed(2));
    }

    //////////////////////////////////////////////////
    // AUTOMÁTICO
    //////////////////////////////////////////////////

    const percentualAutomatico = params.kgBruto * 0.02;

    let adicionalKg = 0;

    switch (params.modeloCaminhao) {
      //////////////////////////////////////////////////
      // TRUCK
      //////////////////////////////////////////////////

      case ModeloCaminhao.TRUCK:
        adicionalKg = 1000;
        break;

      //////////////////////////////////////////////////
      // BITRUCK
      //////////////////////////////////////////////////

      case ModeloCaminhao.BITRUCK:
        adicionalKg = 1500;
        break;

      //////////////////////////////////////////////////
      // CARRETA
      //////////////////////////////////////////////////

      case ModeloCaminhao.CARRETA:
        adicionalKg = 2000;
        break;
    }

    return Number((percentualAutomatico + adicionalKg).toFixed(2));
  }

  //////////////////////////////////////////////////
  // PESO LÍQUIDO
  //////////////////////////////////////////////////

  private calcularPesoLiquido(kgBruto: number, descontoKg: number): number {
    const pesoLiquido = kgBruto - descontoKg;

    if (pesoLiquido <= 0) {
      throw new BadRequestException('Peso líquido inválido');
    }

    return Number(pesoLiquido.toFixed(2));
  }

  //////////////////////////////////////////////////
  // TOTAL BRUTO
  //////////////////////////////////////////////////

  private calcularTotalBruto(
    kgLiquido: number,
    precoKg: Prisma.Decimal,
  ): Prisma.Decimal {
    return q2(new Prisma.Decimal(kgLiquido).mul(precoKg));
  }

  //////////////////////////////////////////////////
  // VALOR FINAL
  //////////////////////////////////////////////////

  private calcularValorTotal(
    totalBruto: Prisma.Decimal,
    despesas: Prisma.Decimal,
  ): Prisma.Decimal {
    const valorFinal = totalBruto.sub(despesas);

    if (valorFinal.lte(0)) {
      throw new BadRequestException('Valor final inválido');
    }

    return valorFinal;
  }
}
