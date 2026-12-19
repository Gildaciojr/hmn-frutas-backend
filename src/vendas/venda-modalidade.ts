import { BadRequestException } from '@nestjs/common';
import {
  ModalidadeVenda,
  Prisma,
  ResponsabilidadeFrete,
  TipoFreteVenda,
} from '@prisma/client';

/**
 * Único ponto de composição do total comercial da venda.
 * - VENDA_COLOCADA:   mercadoria − frete − adiantamento (frete embutido no preço).
 * - VENDA_MAIS_FRETE: mercadoria + frete − adiantamento (frete integra o título da HMN).
 * - Com `responsabilidadeFrete` (venda nova): SEM_FRETE, CLIENTE_PAGA e EMPRESA_PAGA = mercadoria; EMPRESA_COBRA = mercadoria + frete.
 * `mercadoria` é peso líquido × preço (ou o valor negociado já confirmado).
 */
export function totalDaVenda(
  modalidade: ModalidadeVenda,
  mercadoria: Prisma.Decimal.Value,
  frete: Prisma.Decimal.Value,
  adiantamento: Prisma.Decimal.Value,
  responsabilidade?: ResponsabilidadeFrete | null,
): Prisma.Decimal {
  const base = new Prisma.Decimal(mercadoria);
  const f = new Prisma.Decimal(frete);
  if (responsabilidade) {
    // Regra nova: só "empresa cobra do cliente" altera o título; as demais usam apenas a mercadoria.
    const comResponsabilidade =
      responsabilidade === ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE
        ? base.add(f)
        : base;
    return comResponsabilidade.sub(new Prisma.Decimal(adiantamento));
  }
  const comFrete =
    modalidade === ModalidadeVenda.VENDA_MAIS_FRETE ? base.add(f) : base.sub(f);
  return comFrete.sub(new Prisma.Decimal(adiantamento));
}

/** Forma de preço coerente com a responsabilidade; nula quando a venda segue a regra legada. */
export function modalidadeDaResponsabilidade(
  responsabilidade: ResponsabilidadeFrete | null | undefined,
): ModalidadeVenda | null {
  if (!responsabilidade) return null;
  return responsabilidade === ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE
    ? ModalidadeVenda.VENDA_MAIS_FRETE
    : ModalidadeVenda.VENDA_COLOCADA;
}

/** FOB/CIF deixam de ser decisão do usuário: derivados apenas para documentos e compatibilidade. */
export function tipoFreteDaResponsabilidade(
  responsabilidade: ResponsabilidadeFrete | null | undefined,
): TipoFreteVenda | null {
  if (!responsabilidade || responsabilidade === ResponsabilidadeFrete.SEM_FRETE)
    return null;
  return responsabilidade === ResponsabilidadeFrete.CLIENTE_PAGA_TRANSPORTADOR
    ? TipoFreteVenda.FOB
    : TipoFreteVenda.CIF;
}

export function assertResponsabilidadeFrete(
  responsabilidade: ResponsabilidadeFrete | null | undefined,
  frete: Prisma.Decimal.Value,
  custoTransportador?: number,
): void {
  if (!responsabilidade) {
    if (custoTransportador !== undefined) {
      throw new BadRequestException(
        'O custo do transportador só existe quando a empresa cobra o frete do cliente.',
      );
    }
    return;
  }
  const valor = new Prisma.Decimal(frete);
  if (responsabilidade === ResponsabilidadeFrete.SEM_FRETE && valor.gt(0)) {
    throw new BadRequestException(
      'Venda sem frete não pode ter valor de frete.',
    );
  }
  if (responsabilidade !== ResponsabilidadeFrete.SEM_FRETE && valor.lte(0)) {
    throw new BadRequestException(
      'Informe o valor do frete ou escolha "Sem frete".',
    );
  }
  if (
    custoTransportador !== undefined &&
    responsabilidade !== ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE
  ) {
    throw new BadRequestException(
      'O custo do transportador só existe quando a empresa cobra o frete do cliente.',
    );
  }
}
