import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CHAVE_OPERACAO,
  identidadeDuravel,
  sha256,
} from '../common/utils/identidade-duravel';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateTransacaoDto } from './dto/create-transacao.dto';
import { FinanceiroService } from './financeiro.service';
import { serializableTransaction } from './financial-state';

const ENTIDADE = 'LancamentoManual';

export function impressaoLancamento(data: CreateTransacaoDto): string {
  const texto = (valor: string | undefined) => valor?.trim() || null;
  return sha256(
    JSON.stringify({
      versao: 1,
      tipo: data.tipo,
      valor: new Prisma.Decimal(data.valor).toFixed(2),
      descricao: texto(data.descricao),
      clienteId: data.clienteId ?? null,
      referencia: texto(data.referencia),
      formaPagamento: data.formaPagamento ?? null,
      vencimento: data.vencimento ?? null,
      observacoes: texto(data.observacoes),
    }),
  );
}

/** Lançamento manual: a mesma intenção reenviada devolve o título já criado, nunca um segundo. */
@Injectable()
export class LancamentoManualService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly financeiro: FinanceiroService,
  ) {}

  async registrar(
    data: CreateTransacaoDto,
    ator: { id: string; nome: string },
    chaveRecebida: string | undefined,
  ) {
    if (!chaveRecebida)
      throw new HttpException(
        {
          code: 'INTENCAO_OBRIGATORIA',
          message:
            'Atualize a aplicação e envie Idempotency-Key para este lançamento.',
        },
        428,
      );
    if (!CHAVE_OPERACAO.test(chaveRecebida))
      throw new BadRequestException('Idempotency-Key deve ser UUID');
    const chave = chaveRecebida.toLowerCase();
    const id = identidadeDuravel(ENTIDADE, ator.id, chave);
    const impressao = impressaoLancamento(data);
    try {
      return await serializableTransaction(this.prisma, async (tx) => {
        const anterior = await this.localizar(tx, id, impressao);
        if (anterior) return { lancamento: anterior, repetida: true };
        const lancamento = await this.financeiro.createTransacaoManual(
          data,
          tx,
        );
        await tx.auditoriaOperacional.create({
          data: {
            id,
            atorId: ator.id,
            operadorNome: ator.nome,
            entidade: ENTIDADE,
            entidadeId: lancamento.id,
            acao: 'CRIAR',
            chave,
            depois: { impressao, valor: lancamento.valor.toFixed(2) },
          },
        });
        return { lancamento, repetida: false };
      });
    } catch (error: unknown) {
      // Outra requisição com a mesma chave venceu: devolve o título dela, sem novo lançamento.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const vencedor = await this.localizar(this.prisma, id, impressao);
        if (vencedor) return { lancamento: vencedor, repetida: true };
      }
      throw error;
    }
  }

  /** Conferência de resultado desconhecido: somente leitura. */
  async consultar(chave: string, atorId: string) {
    if (!CHAVE_OPERACAO.test(chave))
      throw new BadRequestException('Identificação inválida');
    const lancamento = await this.localizar(
      this.prisma,
      identidadeDuravel(ENTIDADE, atorId, chave),
    );
    return { registrada: lancamento !== null, lancamento };
  }

  private async localizar(
    db: Pick<Prisma.TransactionClient, 'auditoriaOperacional' | 'transacao'>,
    id: string,
    impressao?: string,
  ) {
    const registro = await db.auditoriaOperacional.findUnique({
      where: { id },
    });
    if (!registro) return null;
    const { depois } = registro;
    if (
      impressao !== undefined &&
      (!depois ||
        typeof depois !== 'object' ||
        Array.isArray(depois) ||
        depois.impressao !== impressao)
    )
      throw new ConflictException({
        code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
        message:
          'Este lançamento já foi registrado com outros dados. Consulte o resultado anterior.',
      });
    return db.transacao.findUniqueOrThrow({
      where: { id: registro.entidadeId },
      include: { cliente: true, fornecedor: true, compra: true, venda: true },
    });
  }
}
