import { ModalidadeVenda, Prisma } from '@prisma/client';

/**
 * Único ponto de composição do total comercial da venda.
 * - VENDA_COLOCADA:   mercadoria − frete − adiantamento (frete embutido no preço).
 * - VENDA_MAIS_FRETE: mercadoria + frete − adiantamento (frete integra o título da HMN).
 * `mercadoria` é peso líquido × preço (ou o valor negociado já confirmado).
 */
export function totalDaVenda(
  modalidade: ModalidadeVenda,
  mercadoria: Prisma.Decimal.Value,
  frete: Prisma.Decimal.Value,
  adiantamento: Prisma.Decimal.Value,
): Prisma.Decimal {
  const base = new Prisma.Decimal(mercadoria);
  const f = new Prisma.Decimal(frete);
  const comFrete =
    modalidade === ModalidadeVenda.VENDA_MAIS_FRETE ? base.add(f) : base.sub(f);
  return comFrete.sub(new Prisma.Decimal(adiantamento));
}
