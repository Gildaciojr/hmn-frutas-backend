import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { consultaDaCentral } from './central.sql';
import type { Quitacao, Situacao } from './comprovante';
import {
  ComprovantesService,
  consolidar,
  type Contexto,
  type Lancamento,
} from './comprovantes.service';
import type { ConsultarCentralDto } from './dto';

export type SituacaoCentral =
  | Situacao
  | 'PARCIALMENTE_ESTORNADO'
  | 'PARCIALMENTE_CANCELADO';

export interface LancamentoCentral {
  pagamentoId: string;
  numero: string;
  referencia: string;
  valor: string;
  quitacao: Quitacao;
  situacao: Situacao;
}

export interface DocumentoCentral {
  chave: string;
  categoria: 'PAGAMENTO' | 'RECEBIMENTO' | 'ESTORNO';
  documento: 'PAGAMENTO' | 'OPERACAO' | 'ESTORNO';
  pagamentoId: string;
  numero: string;
  contraparte: { tipo: 'CLIENTE' | 'FORNECEDOR'; nome: string };
  valor: string;
  efetuadoEm: string;
  formaPagamento: string;
  referencias: string[];
  situacao: SituacaoCentral;
  quitacao: Quitacao | null;
  original: string | null;
  /** Preenchido somente no pagamento de várias cargas. */
  lancamentos: LancamentoCentral[];
}

interface Localizado {
  grupo: string;
  pagamentoId: string;
  categoria: 'L' | 'E';
}

function situacaoDoConjunto(lancamentos: Lancamento[]): SituacaoCentral {
  const { situacao } = consolidar(lancamentos);
  if (situacao !== 'VALIDO') return situacao;
  if (lancamentos.every((item) => item.situacao === 'VALIDO')) return 'VALIDO';
  return lancamentos.some((item) => item.situacao === 'ESTORNADO')
    ? 'PARCIALMENTE_ESTORNADO'
    : 'PARCIALMENTE_CANCELADO';
}

@Injectable()
export class CentralComprovantesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly comprovantes: ComprovantesService,
  ) {}

  /**
   * Somente leitura, numa única fotografia do banco. Disponível a quem pode emitir comprovantes
   * (decisão do proprietário): a lista não traz motivo de estorno, observações nem operador.
   */
  listar(filtros: ConsultarCentralDto, atorId: string) {
    const pagina = filtros.pagina ?? 1;
    const limite = filtros.limite ?? 20;
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const ator = await tx.user.findUnique({
          where: { id: atorId },
          select: { id: true },
        });
        if (!ator)
          throw new ForbiddenException(
            'Usuário sem acesso aos comprovantes financeiros.',
          );
        const consulta = consultaDaCentral(filtros);
        const [contagem] = await tx.$queryRaw<{ total: number }[]>(
          consulta.total,
        );
        const localizados = await tx.$queryRaw<Localizado[]>(
          consulta.pagina(limite, (pagina - 1) * limite),
        );
        const itens: DocumentoCentral[] = [];
        for (const localizado of localizados)
          itens.push(
            this.montar(
              localizado,
              await this.comprovantes.lerContexto(tx, localizado.pagamentoId),
            ),
          );
        return { pagina, limite, total: contagem.total, itens };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 20_000,
      },
    );
  }

  private montar(
    { grupo, categoria }: Localizado,
    { natureza, contraparte, lancamento, operacao }: Contexto,
  ): DocumentoCentral {
    const { pagamento } = lancamento;
    const comum = {
      chave: grupo,
      pagamentoId: pagamento.id,
      contraparte: { tipo: contraparte.tipo, nome: contraparte.nome },
      formaPagamento: pagamento.formaPagamento,
    };
    if (categoria === 'E' && lancamento.estorno)
      return {
        ...comum,
        categoria: 'ESTORNO',
        documento: 'ESTORNO',
        numero: lancamento.estorno.numero,
        valor: pagamento.valor.toFixed(2),
        efetuadoEm: lancamento.estorno.efetuadoEm.toISOString(),
        referencias: [lancamento.referencia],
        situacao: 'ESTORNADO',
        quitacao: null,
        original: lancamento.numero,
        lancamentos: [],
      };
    const itens = operacao?.lancamentos ?? [lancamento];
    return {
      ...comum,
      categoria: natureza,
      documento: operacao ? 'OPERACAO' : 'PAGAMENTO',
      numero: operacao
        ? this.comprovantes.numeroDaOperacao(natureza, operacao)
        : lancamento.numero,
      valor: consolidar(itens).valor.toFixed(2),
      efetuadoEm: pagamento.pagoEm.toISOString(),
      referencias: [...new Set(itens.map((item) => item.referencia))],
      situacao: situacaoDoConjunto(itens),
      quitacao: operacao ? null : lancamento.quitacao,
      original: null,
      lancamentos: operacao
        ? itens.map((item) => ({
            pagamentoId: item.pagamento.id,
            numero: item.numero,
            referencia: item.referencia,
            valor: item.pagamento.valor.toFixed(2),
            quitacao: item.quitacao,
            situacao: item.situacao,
          }))
        : [],
    };
  }
}
