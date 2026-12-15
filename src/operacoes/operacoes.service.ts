import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { TipoIntencaoOperacional } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ComprasService } from '../compras/compras.service';
import { VendasService } from '../vendas/vendas.service';
import { CreationIntent, withOperationalIntention } from '../common/utils/operational-intention';
import { CreateCompraVendaDto } from './create-compra-venda.dto';

@Injectable()
export class OperacoesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly compras: ComprasService,
    private readonly vendas: VendasService,
  ) {}

  /** Compra e venda vinculada numa única transação: ou as duas existem, ou nenhuma. */
  async criarCompraVenda(
    data: CreateCompraVendaDto,
    usuario: { id: string; nome: string },
    intent?: CreationIntent,
  ) {
    if (data.venda.compraOrigemId !== undefined) {
      throw new BadRequestException('A venda usa a compra deste mesmo registro; não informe compraOrigemId');
    }
    this.vendas.assertPagamentoPendente(data.venda);
    return withOperationalIntention(
      this.prisma, usuario.id, TipoIntencaoOperacional.COMPRA_VENDA_CRIAR, data, intent,
      async (tx) => {
        const compra = await this.compras.createInTransaction(tx, data.compra, usuario);
        const venda = await this.vendas.createInTransaction(tx, { ...data.venda, compraOrigemId: compra.id }, usuario);
        // Releitura: o título da venda atualiza a revisão da compra.
        return {
          id: compra.id,
          compra: await tx.compra.findUniqueOrThrow({ where: { id: compra.id } }),
          venda: await tx.venda.findUniqueOrThrow({ where: { id: venda.id } }),
        };
      },
      async (tx, result) => {
        const titulo = await tx.transacao.findFirst({ where: { compraId: result.compra.id }, orderBy: { id: 'asc' } });
        if (!titulo) throw new ConflictException('Criação sem título financeiro bloqueada');
        return { compraId: result.compra.id, vendaId: result.venda.id, transacaoId: titulo.id };
      },
    );
  }
}
