import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import {
  estaArquivada,
  type EntidadeArquivo,
} from '../common/utils/arquivo-operacao';
import {
  CHAVE_OPERACAO as UUID,
  identidadeDuravel,
  sha256,
} from '../common/utils/identidade-duravel';
import { serializableTransaction } from '../financeiro/financial-state';
import { PrismaService } from '../prisma/prisma.service';

export type TipoArquivo = 'COMPRA' | 'VENDA';
type Acao = 'ARQUIVAR' | 'RESTAURAR';

const entidadeDe = (tipo: TipoArquivo): EntidadeArquivo =>
  tipo === 'COMPRA' ? 'ArquivoCompra' : 'ArquivoVenda';

export function operacaoArquivoId(
  tipo: TipoArquivo,
  atorId: string,
  chave: string,
): string {
  return identidadeDuravel(entidadeDe(tipo), atorId, chave);
}

/**
 * Arquivar esconde uma operação cancelada das listas operacionais e restaurar devolve a visibilidade.
 * Não reativa a operação, não mexe em estoque, títulos, pagamentos, numeração nem relatórios financeiros.
 */
@Injectable()
export class ArquivoOperacaoService {
  constructor(private readonly prisma: PrismaService) {}

  private async exigirProprietario(atorId: string) {
    const ator = await this.prisma.user.findUnique({
      where: { id: atorId },
      select: { role: true },
    });
    if (ator?.role !== Role.ADMIN)
      throw new ForbiddenException(
        'Somente o proprietário pode arquivar ou restaurar operações.',
      );
  }

  async arquivada(
    db: Pick<PrismaService, '$queryRaw'>,
    tipo: TipoArquivo,
    id: string,
  ): Promise<boolean> {
    return estaArquivada(db, entidadeDe(tipo), id);
  }

  async estado(tipo: TipoArquivo, id: string) {
    return { id, tipo, arquivada: await this.arquivada(this.prisma, tipo, id) };
  }

  async executar(
    acao: Acao,
    tipo: TipoArquivo,
    id: string,
    motivo: string | undefined,
    ator: { id: string; nome: string },
    chaveRecebida: string | undefined,
  ): Promise<{ resultado: Prisma.JsonObject; repetida: boolean }> {
    if (!chaveRecebida)
      throw new HttpException(
        {
          code: 'INTENCAO_OBRIGATORIA',
          message: 'Atualize a aplicação e envie Idempotency-Key.',
        },
        428,
      );
    if (!UUID.test(chaveRecebida))
      throw new BadRequestException('Idempotency-Key deve ser UUID');
    await this.exigirProprietario(ator.id);
    const chave = chaveRecebida.toLowerCase();
    const opId = operacaoArquivoId(tipo, ator.id, chave);
    const impressao = sha256(JSON.stringify({ v: 1, acao, tipo, id }));
    return serializableTransaction(this.prisma, async (tx) => {
      const anterior = await tx.auditoriaOperacional.findUnique({
        where: { id: opId },
      });
      if (anterior) {
        const depois = anterior.depois as Prisma.JsonObject;
        if (depois.impressao !== impressao)
          throw new ConflictException({
            code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
            message: 'Esta chave já foi usada em outra operação.',
          });
        return { resultado: depois, repetida: true };
      }
      const status =
        tipo === 'COMPRA'
          ? (
              await tx.compra.findUnique({
                where: { id },
                select: { status: true },
              })
            )?.status
          : (
              await tx.venda.findUnique({
                where: { id },
                select: { status: true },
              })
            )?.status;
      if (!status) throw new NotFoundException('Operação não encontrada.');
      const cancelada: boolean = status === 'CANCELADA';
      if (!cancelada)
        throw new ConflictException({
          code: 'ARQUIVO_SO_CANCELADA',
          message:
            'Só é possível arquivar uma operação já cancelada. Cancele a operação primeiro.',
        });
      const jaArquivada = await this.arquivada(tx, tipo, id);
      if (acao === 'ARQUIVAR' && jaArquivada)
        throw new ConflictException({
          code: 'JA_ARQUIVADA',
          message: 'Esta operação já está arquivada.',
        });
      if (acao === 'RESTAURAR' && !jaArquivada)
        throw new ConflictException({
          code: 'NAO_ARQUIVADA',
          message: 'Esta operação não está arquivada.',
        });
      const agora = new Date();
      const resultado: Prisma.JsonObject = {
        id,
        tipo,
        arquivada: acao === 'ARQUIVAR',
        em: agora.toISOString(),
        impressao,
      };
      await tx.auditoriaOperacional.create({
        data: {
          id: opId,
          atorId: ator.id,
          operadorNome: ator.nome,
          entidade: entidadeDe(tipo),
          entidadeId: id,
          acao,
          motivo: motivo || null,
          chave,
          antes: { arquivada: jaArquivada },
          depois: resultado,
          createdAt: agora,
        },
      });
      return { resultado, repetida: false };
    });
  }
}
