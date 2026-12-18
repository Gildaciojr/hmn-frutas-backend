import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma, TipoTransacao } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FinanceiroService } from './financeiro.service';
import { openFinancialStatuses, serializableTransaction } from './financial-state';
import type { RegistrarPagamentosSelecionadosDto } from './dto/pagamentos-selecionados.dto';

const ENTIDADE = 'PagamentoSelecionado';
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/**
 * Identidade durável da operação: é a chave primária da linha de auditoria (imutável por trigger),
 * gravada na mesma transação dos pagamentos. A mesma chave nunca registra duas operações.
 */
export function operacaoPagamentoId(atorId: string, chave: string): string {
  const hash = sha256(`${ENTIDADE}:${atorId}:${chave.toLowerCase()}`);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join('-');
}

export function impressaoPagamento(
  data: RegistrarPagamentosSelecionadosDto,
): string {
  const itens = data.itens
    .map((item) => ({
      id: item.transacaoId,
      revisao: item.revisao,
      updatedAt: new Date(item.updatedAt).toISOString(),
      valor: new Prisma.Decimal(item.valor).toFixed(2),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return sha256(
    JSON.stringify({
      versao: 1,
      tipo: data.tipo,
      contraparteId: data.contraparteId,
      formaPagamento: data.formaPagamento,
      pagoEm: new Date(data.pagoEm).toISOString(),
      observacoes: data.observacoes?.trim() || null,
      itens,
    }),
  );
}

function documentoDoTitulo(titulo: {
  descricao: string | null;
  compra: { numeroFolha: string | null } | null;
  venda: { numeroPedido: string | null } | null;
}): string {
  if (titulo.compra) return 'Folha ' + (titulo.compra.numeroFolha ?? '—');
  if (titulo.venda) return 'Pedido ' + (titulo.venda.numeroPedido ?? '—');
  return titulo.descricao ?? 'Título avulso';
}

@Injectable()
export class PagamentosSelecionadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly financeiro: FinanceiroService,
  ) {}

  async registrar(
    data: RegistrarPagamentosSelecionadosDto,
    ator: { id: string; nome: string },
    chaveRecebida: string | undefined,
  ): Promise<{ operacao: Prisma.JsonObject; repetida: boolean }> {
    if (!chaveRecebida)
      throw new HttpException(
        {
          code: 'INTENCAO_OBRIGATORIA',
          message:
            'Atualize a aplicação e envie Idempotency-Key para este pagamento.',
        },
        428,
      );
    if (!UUID.test(chaveRecebida))
      throw new BadRequestException('Idempotency-Key deve ser UUID');
    if (data.confirmacao !== true)
      throw new BadRequestException('Confirme o registro do pagamento');
    const ids = data.itens.map((item) => item.transacaoId).sort();
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('Há carga repetida na seleção.');

    const chave = chaveRecebida.toLowerCase();
    const id = operacaoPagamentoId(ator.id, chave);
    const impressao = impressaoPagamento(data);
    try {
      return await serializableTransaction(this.prisma, async (tx) => {
        const anterior = await this.localizar(tx, id, impressao);
        if (anterior) return { operacao: anterior, repetida: true };
        const operacao = await this.aplicar(tx, data, ids, chave);
        await tx.auditoriaOperacional.create({
          data: {
            id,
            atorId: ator.id,
            operadorNome: ator.nome,
            entidade: ENTIDADE,
            entidadeId: data.contraparteId,
            acao: 'PAGAMENTO',
            motivo: data.observacoes?.trim() || null,
            chave,
            depois: { impressao, operacao },
          },
        });
        return { operacao, repetida: false };
      });
    } catch (error: unknown) {
      // Outra requisição com a mesma chave venceu: devolve o resultado dela, sem novo pagamento.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const vencedora = await this.localizar(this.prisma, id, impressao);
        if (vencedora) return { operacao: vencedora, repetida: true };
      }
      throw error;
    }
  }

  /** Conferência de resultado desconhecido: somente leitura. */
  async consultar(chave: string, atorId: string) {
    if (!UUID.test(chave))
      throw new BadRequestException('Identificação inválida');
    const operacao = await this.localizar(
      this.prisma,
      operacaoPagamentoId(atorId, chave),
    );
    return { registrada: operacao !== null, operacao };
  }

  private async localizar(
    db: Pick<Prisma.TransactionClient, 'auditoriaOperacional'>,
    id: string,
    impressao?: string,
  ): Promise<Prisma.JsonObject | null> {
    const row = await db.auditoriaOperacional.findUnique({ where: { id } });
    if (!row) return null;
    const registro = row.depois;
    const operacao =
      registro && typeof registro === 'object' && !Array.isArray(registro)
        ? registro
        : null;
    const resultado = operacao?.operacao;
    if (
      !operacao ||
      !resultado ||
      typeof resultado !== 'object' ||
      Array.isArray(resultado)
    )
      throw new ConflictException('Registro da operação indisponível');
    if (impressao !== undefined && operacao.impressao !== impressao)
      throw new ConflictException({
        code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
        message:
          'Esta operação já foi registrada com outros dados. Consulte o resultado anterior.',
      });
    return resultado;
  }

  private async aplicar(
    tx: Prisma.TransactionClient,
    data: RegistrarPagamentosSelecionadosDto,
    ids: string[],
    chave: string,
  ) {
    const entrada = data.tipo === TipoTransacao.ENTRADA;
    const contraparte = entrada
      ? await tx.cliente
          .findUnique({
            where: { id: data.contraparteId },
            select: { nome: true },
          })
          .then((cliente) => cliente?.nome)
      : await tx.fornecedor
          .findUnique({
            where: { id: data.contraparteId },
            select: { nome: true, sobrenome: true },
          })
          .then(
            (fornecedor) =>
              fornecedor &&
              [fornecedor.nome, fornecedor.sobrenome].filter(Boolean).join(' '),
          );
    if (!contraparte)
      throw new NotFoundException(
        entrada ? 'Cliente não encontrado' : 'Fornecedor não encontrado',
      );

    // Ordem fixa de bloqueio: operadores concorrentes não se bloqueiam em círculo.
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Transacao" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`,
    );
    const registros = await tx.transacao.findMany({
      where: { id: { in: ids } },
    });
    const compras = await tx.compra.findMany({
      where: { id: { in: registros.flatMap((r) => r.compraId ?? []) } },
      select: { id: true, numeroFolha: true },
    });
    const vendas = await tx.venda.findMany({
      where: { id: { in: registros.flatMap((r) => r.vendaId ?? []) } },
      select: { id: true, numeroPedido: true },
    });

    // Toda a seleção é validada antes da primeira gravação.
    const selecao = data.itens.map((item) => {
      const titulo = registros.find((r) => r.id === item.transacaoId);
      if (!titulo)
        throw new NotFoundException('Título selecionado não encontrado');
      const documento = documentoDoTitulo({
        descricao: titulo.descricao,
        compra: compras.find((c) => c.id === titulo.compraId) ?? null,
        venda: vendas.find((v) => v.id === titulo.vendaId) ?? null,
      });
      if (titulo.tipo !== data.tipo)
        throw new BadRequestException(
          `${documento}: não é permitido misturar pagamentos e recebimentos.`,
        );
      if (
        (entrada ? titulo.clienteId : titulo.fornecedorId) !==
        data.contraparteId
      )
        throw new BadRequestException(
          `${documento}: pertence a outro ${entrada ? 'cliente' : 'fornecedor'}.`,
        );
      if (titulo.substituidaPorAcordoId || titulo.acordoOrigemId)
        throw new ConflictException(
          `${documento}: vinculado a acordo financeiro. Registre o pagamento no acordo.`,
        );
      if (
        titulo.revisao !== item.revisao ||
        titulo.updatedAt.toISOString() !==
          new Date(item.updatedAt).toISOString()
      )
        throw new ConflictException({
          code: 'OPERACAO_DESATUALIZADA',
          message: `${documento}: o saldo ou a operação mudou depois que a tela foi aberta. Nada foi registrado; revise os valores atuais.`,
          titulosAlterados: [titulo.id],
        });
      if (
        openFinancialStatuses.includes(titulo.statusFinanceiro) &&
        new Prisma.Decimal(item.valor).gt(titulo.valorRestante ?? 0)
      )
        throw new BadRequestException(
          `${documento}: valor acima do saldo em aberto.`,
        );
      return { item, titulo, documento };
    });

    const pagoEm = new Date(data.pagoEm).toISOString();
    const observacoes = data.observacoes?.trim() || null;
    let total = new Prisma.Decimal(0);
    const itens: Prisma.JsonObject[] = [];
    for (const { item, titulo, documento } of selecao) {
      const pago = await this.financeiro.applyPayment(tx, titulo, {
        valor: item.valor,
        formaPagamento: data.formaPagamento,
        pagoEm,
        ...(observacoes ? { observacoes } : {}),
      });
      total = total.add(pago.pagamentoRegistrado.valor);
      itens.push({
        transacaoId: titulo.id,
        pagamentoId: pago.pagamentoRegistrado.id,
        compraId: titulo.compraId,
        vendaId: titulo.vendaId,
        documento,
        valor: pago.pagamentoRegistrado.valor.toFixed(2),
        saldoAnterior: new Prisma.Decimal(titulo.valorRestante ?? 0).toFixed(2),
        saldoRestante: new Prisma.Decimal(pago.valorRestante ?? 0).toFixed(2),
        statusFinanceiro: pago.statusFinanceiro,
      });
    }
    return {
      id: chave,
      tipo: data.tipo,
      contraparteId: data.contraparteId,
      contraparte,
      formaPagamento: data.formaPagamento,
      pagoEm,
      observacoes,
      total: total.toFixed(2),
      itens,
    };
  }
}
