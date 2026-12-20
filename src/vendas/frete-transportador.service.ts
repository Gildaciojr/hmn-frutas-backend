import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FinalidadeDespesa,
  Prisma,
  ResponsabilidadeFrete,
  Role,
  StatusFinanceiro,
  StatusVenda,
  TipoTransacao,
} from '@prisma/client';
import {
  CHAVE_OPERACAO,
  identidadeDuravel,
  sha256,
} from '../common/utils/identidade-duravel';
import { serializableTransaction } from '../financeiro/financial-state';
import { PrismaService } from '../prisma/prisma.service';
import type {
  EstornarFreteTransportadorDto,
  PagarFreteTransportadorDto,
} from './dto/frete-transportador.dto';

const ENTIDADE_PAGAMENTO = 'PagamentoFrete';
const ENTIDADE_ESTORNO = 'EstornoPagamentoFrete';

type Db = Pick<
  Prisma.TransactionClient,
  'venda' | 'despesaOperacional' | 'auditoriaOperacional'
>;

const dec = (valor: Prisma.Decimal.Value | null | undefined) =>
  new Prisma.Decimal(valor ?? 0);

/** Custo previsto do transporte assumido pela HMN: nunca é pagamento. */
export function custoPrevistoDoFrete(venda: {
  responsabilidadeFrete: ResponsabilidadeFrete | null;
  freteTotal: Prisma.Decimal | null;
  custoFreteTransportador: Prisma.Decimal | null;
}): Prisma.Decimal {
  if (venda.responsabilidadeFrete === ResponsabilidadeFrete.EMPRESA_PAGA)
    return dec(venda.freteTotal);
  if (
    venda.responsabilidadeFrete ===
    ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE
  )
    return dec(venda.custoFreteTransportador);
  return dec(0);
}

/** Pagamento do transportador vinculado à venda: previsto, pago e pendente, com estorno e idempotência. */
@Injectable()
export class FreteTransportadorService {
  constructor(private readonly prisma: PrismaService) {}

  async resumo(vendaId: string, db: Db = this.prisma) {
    const venda = await db.venda.findUnique({
      where: { id: vendaId },
      select: {
        id: true,
        status: true,
        numeroRomaneio: true,
        compraOrigemNumeroFolha: true,
        compraOrigemId: true,
        valorTotal: true,
        responsabilidadeFrete: true,
        freteTotal: true,
        custoFreteTransportador: true,
        clienteNomeSnapshot: true,
        cliente: { select: { nome: true } },
      },
    });
    if (!venda) throw new NotFoundException('Venda não encontrada');
    const despesas = await db.despesaOperacional.findMany({
      where: { vendaId, finalidade: FinalidadeDespesa.FRETE_VENDA },
      include: {
        transacao: {
          include: {
            pagamentos: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const estornos = await db.auditoriaOperacional.findMany({
      where: {
        entidade: ENTIDADE_ESTORNO,
        entidadeId: { in: despesas.map((d) => d.id) },
      },
      select: {
        entidadeId: true,
        motivo: true,
        operadorNome: true,
        createdAt: true,
      },
    });
    const porDespesa = new Map(estornos.map((e) => [e.entidadeId, e]));
    const pagamentos = despesas.map((d) => {
      const estorno = porDespesa.get(d.id);
      const original = d.transacao?.pagamentos.find((p) => p.valor.gt(0));
      return {
        despesaId: d.id,
        valor: d.valor,
        formaPagamento: original?.formaPagamento ?? null,
        pagoEm: original?.pagoEm ?? null,
        observacoes: d.observacoes,
        estornado: Boolean(estorno),
        motivoEstorno: estorno?.motivo ?? null,
        estornadoPor: estorno?.operadorNome ?? null,
        estornadoEm: estorno?.createdAt ?? null,
      };
    });
    const pago = despesas.reduce(
      (acc, d) =>
        acc.plus(
          d.transacao &&
            d.transacao.statusFinanceiro !== StatusFinanceiro.CANCELADO
            ? dec(d.transacao.valorPago)
            : 0,
        ),
      dec(0),
    );
    const custoPrevisto = custoPrevistoDoFrete(venda);
    const cobrado =
      venda.responsabilidadeFrete ===
      ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE
        ? dec(venda.freteTotal)
        : dec(0);
    const saldoAberto = Prisma.Decimal.max(custoPrevisto.minus(pago), 0);
    // Venda cancelada não aceita novo pagamento: a obrigação é preservada e exibida como bloqueada, nunca como saldo normalmente pagável.
    const vendaCancelada = venda.status === StatusVenda.CANCELADA;
    const pendente = vendaCancelada ? dec(0) : saldoAberto;
    const pendenteBloqueado = vendaCancelada ? saldoAberto : dec(0);
    const excedente = Prisma.Decimal.max(pago.minus(custoPrevisto), 0);
    return {
      vendaId: venda.id,
      aplicavel: custoPrevisto.gt(0) || pago.gt(0),
      statusVenda: venda.status,
      responsabilidadeFrete: venda.responsabilidadeFrete,
      romaneio: venda.compraOrigemNumeroFolha ?? venda.numeroRomaneio,
      documentoVenda: venda.numeroRomaneio,
      cargaId: venda.compraOrigemId,
      cliente: venda.cliente?.nome ?? venda.clienteNomeSnapshot ?? null,
      freteCobrado: cobrado,
      custoPrevisto,
      pago,
      pendente,
      pendenteBloqueado,
      excedente,
      resultadoPrevisto: cobrado.minus(custoPrevisto),
      resultadoRealizado: cobrado.minus(pago),
      inconsistencia: excedente.gt(0)
        ? `O valor já pago ao transportador (R$ ${pago.toFixed(2)}) é maior que o custo previsto (R$ ${custoPrevisto.toFixed(2)}). Nenhum pagamento foi alterado: ajuste o custo previsto ou estorne o pagamento incorreto.`
        : null,
      pagamentos,
    };
  }

  async registrar(
    vendaId: string,
    data: PagarFreteTransportadorDto,
    ator: { id: string; nome: string },
    chaveRecebida: string | undefined,
  ) {
    const chave = this.validarChave(chaveRecebida);
    const id = identidadeDuravel(ENTIDADE_PAGAMENTO, ator.id, chave);
    const impressao = sha256(
      JSON.stringify({
        v: 1,
        vendaId,
        valor: dec(data.valor).toFixed(2),
        forma: data.formaPagamento,
        pagoEm: data.pagoEm,
        obs: data.observacoes?.trim() || null,
      }),
    );
    try {
      return await serializableTransaction(this.prisma, async (tx) => {
        const anterior = await tx.auditoriaOperacional.findUnique({
          where: { id },
        });
        if (anterior) {
          const depois = anterior.depois as Prisma.JsonObject;
          if (depois.impressao !== impressao)
            throw new ConflictException({
              code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
              message:
                'Esta chave já registrou outro pagamento. Consulte o resultado anterior.',
            });
          return { resumo: await this.resumo(vendaId, tx), repetida: true };
        }
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Venda" WHERE id = ${vendaId} FOR UPDATE`,
        );
        const atual = await this.resumo(vendaId, tx);
        if (atual.statusVenda === StatusVenda.CANCELADA)
          throw new ConflictException({
            code: 'VENDA_CANCELADA',
            message:
              'Venda cancelada: não é possível registrar novo pagamento ao transportador. Pagamentos já feitos continuam registrados.',
          });
        if (atual.custoPrevisto.lte(0))
          throw new ConflictException({
            code: 'FRETE_SEM_CUSTO_DA_EMPRESA',
            message: 'Esta venda não tem custo de transporte a pagar pela HMN.',
          });
        const valor = dec(data.valor);
        if (valor.gt(atual.pendente))
          throw new ConflictException({
            code: 'PAGAMENTO_ACIMA_DO_PENDENTE',
            message: `O valor excede o saldo pendente do frete (R$ ${atual.pendente.toFixed(2)}).`,
          });
        const pagoEm = new Date(data.pagoEm);
        const atividade = `Frete da venda ${atual.romaneio ?? atual.documentoVenda ?? atual.vendaId}`;
        const transacao = await tx.transacao.create({
          data: {
            tipo: TipoTransacao.SAIDA,
            valor,
            valorPago: valor,
            valorRestante: dec(0),
            statusFinanceiro: StatusFinanceiro.PAGO,
            descricao: atividade,
            observacoes: data.observacoes,
            pagoEm,
            formaPagamento: data.formaPagamento,
            vencimento: pagoEm,
          },
        });
        await tx.pagamentoTransacao.create({
          data: {
            transacaoId: transacao.id,
            valor,
            valorRestanteApos: dec(0),
            formaPagamento: data.formaPagamento,
            pagoEm,
            observacoes: data.observacoes,
          },
        });
        const despesa = await tx.despesaOperacional.create({
          data: {
            data: pagoEm,
            atividade,
            valor,
            observacoes: data.observacoes,
            transacaoId: transacao.id,
            vendaId,
            finalidade: FinalidadeDespesa.FRETE_VENDA,
          },
        });
        await tx.auditoriaOperacional.create({
          data: {
            id,
            atorId: ator.id,
            operadorNome: ator.nome,
            entidade: ENTIDADE_PAGAMENTO,
            entidadeId: despesa.id,
            acao: 'CRIAR',
            chave,
            depois: { impressao, valor: valor.toFixed(2), vendaId },
          },
        });
        return { resumo: await this.resumo(vendaId, tx), repetida: false };
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const venc = await this.prisma.auditoriaOperacional.findUnique({
          where: { id },
        });
        if (venc && (venc.depois as Prisma.JsonObject).impressao === impressao)
          return { resumo: await this.resumo(vendaId), repetida: true };
      }
      throw error;
    }
  }

  async estornar(
    vendaId: string,
    despesaId: string,
    data: EstornarFreteTransportadorDto,
    ator: { id: string; nome: string },
    chaveRecebida: string | undefined,
  ) {
    const chave = this.validarChave(chaveRecebida);
    const motivo = data.motivo.trim();
    if (!motivo)
      throw new BadRequestException(
        'Informe o motivo do cancelamento do pagamento.',
      );
    const usuario = await this.prisma.user.findUnique({
      where: { id: ator.id },
      select: { role: true },
    });
    if (usuario?.role !== Role.ADMIN)
      throw new ForbiddenException(
        'Somente o proprietário pode cancelar pagamentos ao transportador.',
      );
    const id = identidadeDuravel(ENTIDADE_ESTORNO, ator.id, chave);
    try {
      return await serializableTransaction(this.prisma, async (tx) => {
        const anterior = await tx.auditoriaOperacional.findUnique({
          where: { id },
        });
        if (anterior) {
          if (anterior.entidadeId !== despesaId)
            throw new ConflictException({
              code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
              message: 'Esta chave já cancelou outro pagamento.',
            });
          return { resumo: await this.resumo(vendaId, tx), repetida: true };
        }
        const despesa = await tx.despesaOperacional.findUnique({
          where: { id: despesaId },
          include: { transacao: true },
        });
        // Vincula o pagamento à venda informada: impede cancelar pagamento de outra venda ou despesa comum.
        if (
          !despesa ||
          despesa.vendaId !== vendaId ||
          despesa.finalidade !== FinalidadeDespesa.FRETE_VENDA ||
          !despesa.transacao
        )
          throw new NotFoundException(
            'Pagamento de frete não encontrado nesta venda.',
          );
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Transacao" WHERE id = ${despesa.transacao.id} FOR UPDATE`,
        );
        const titulo = await tx.transacao.findUniqueOrThrow({
          where: { id: despesa.transacao.id },
        });
        if (titulo.statusFinanceiro === StatusFinanceiro.CANCELADO)
          throw new ConflictException({
            code: 'PAGAMENTO_JA_CANCELADO',
            message: 'Este pagamento já foi cancelado.',
          });
        const agora = new Date();
        await tx.pagamentoTransacao.create({
          data: {
            transacaoId: titulo.id,
            valor: dec(titulo.valorPago).neg(),
            valorRestanteApos: dec(0),
            formaPagamento: titulo.formaPagamento ?? 'PIX',
            pagoEm: agora,
            observacoes: `[ESTORNO] ${motivo} (frete da venda ${vendaId})`,
          },
        });
        await tx.transacao.update({
          where: { id: titulo.id },
          data: {
            valorPago: dec(0),
            valorRestante: dec(0),
            statusFinanceiro: StatusFinanceiro.CANCELADO,
            observacoes: [
              titulo.observacoes,
              `[PAGAMENTO DE FRETE CANCELADO] ${motivo}`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        });
        await tx.auditoriaOperacional.create({
          data: {
            id,
            atorId: ator.id,
            operadorNome: ator.nome,
            entidade: ENTIDADE_ESTORNO,
            entidadeId: despesaId,
            acao: 'ESTORNAR',
            motivo,
            chave,
            antes: { valor: dec(titulo.valorPago).toFixed(2) },
            depois: { vendaId, transacaoId: titulo.id },
          },
        });
        return { resumo: await this.resumo(vendaId, tx), repetida: false };
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const venc = await this.prisma.auditoriaOperacional.findUnique({
          where: { id },
        });
        if (venc?.entidadeId === despesaId)
          return { resumo: await this.resumo(vendaId), repetida: true };
      }
      throw error;
    }
  }

  /** Relatório interno da HMN. O cliente nunca recebe estes valores. */
  async relatorio(filtro: { somentePendentes?: boolean; busca?: string }) {
    const busca = filtro.busca?.trim();
    const vendas = await this.prisma.venda.findMany({
      where: {
        responsabilidadeFrete: {
          in: [
            ResponsabilidadeFrete.EMPRESA_PAGA,
            ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE,
          ],
        },
        ...(busca
          ? {
              OR: [
                { numeroRomaneio: { contains: busca, mode: 'insensitive' } },
                {
                  compraOrigemNumeroFolha: {
                    contains: busca,
                    mode: 'insensitive',
                  },
                },
                { placa: { contains: busca, mode: 'insensitive' } },
                {
                  clienteNomeSnapshot: { contains: busca, mode: 'insensitive' },
                },
                { cliente: { nome: { contains: busca, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      select: { id: true },
      orderBy: { dataVenda: 'desc' },
      take: 500,
    });
    const linhas: Awaited<ReturnType<FreteTransportadorService['resumo']>>[] =
      [];
    for (const { id } of vendas) {
      const r = await this.resumo(id);
      if (r.statusVenda === StatusVenda.CANCELADA && r.pago.lte(0)) continue;
      if (
        filtro.somentePendentes &&
        r.pendente.lte(0) &&
        r.excedente.lte(0) &&
        r.pendenteBloqueado.lte(0)
      )
        continue;
      linhas.push(r);
    }
    const soma = (
      campo:
        | 'freteCobrado'
        | 'custoPrevisto'
        | 'pago'
        | 'pendente'
        | 'pendenteBloqueado',
    ) => linhas.reduce((a, l) => a.plus(l[campo]), dec(0));
    return {
      totais: {
        freteCobrado: soma('freteCobrado'),
        custoPrevisto: soma('custoPrevisto'),
        pago: soma('pago'),
        pendente: soma('pendente'),
        pendenteBloqueado: soma('pendenteBloqueado'),
      },
      itens: linhas,
    };
  }

  /** Valor efetivamente pago ao transportador (vigente), usado para proteger edições da venda. */
  async totalPago(
    vendaId: string,
    db: Db = this.prisma,
  ): Promise<Prisma.Decimal> {
    return (await this.resumo(vendaId, db)).pago;
  }

  private validarChave(chave: string | undefined): string {
    if (!chave)
      throw new HttpException(
        {
          code: 'INTENCAO_OBRIGATORIA',
          message: 'Envie Idempotency-Key para esta operação.',
        },
        428,
      );
    if (!CHAVE_OPERACAO.test(chave))
      throw new BadRequestException('Idempotency-Key deve ser UUID');
    return chave.toLowerCase();
  }
}
