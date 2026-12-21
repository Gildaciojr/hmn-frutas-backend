import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  ModalidadeVenda,
  Prisma,
  ResponsabilidadeFrete,
  TipoFreteVenda,
} from '@prisma/client';

/** Marca das vendas sob a regra confirmada na 06IJ.14: o frete é pago pelo cliente direto ao motorista. */
export const REGRA_FRETE_ATUAL = 2;

/**
 * Composição exibível das vendas da regra atual. O título (`valorTotal`) é sempre o valor devido à HMN:
 * - Colocado: valor da venda = mercadoria (frete embutido); devido = mercadoria − frete.
 * - + Frete:  valor da venda = mercadoria + frete; devido = mercadoria.
 * O frete abatido nunca é recebimento, despesa nem movimento de caixa.
 */
export function composicaoFrete(venda: {
  regraFrete?: number | null;
  modalidadeVenda?: ModalidadeVenda | string | null;
  valorMelancia?: unknown;
  freteTotal?: unknown;
  descontoFinanceiro?: unknown;
}): { modalidade: 'Colocado' | '+ Frete'; valorVenda: number; frete: number } | null {
  if (venda.regraFrete !== REGRA_FRETE_ATUAL) return null;
  const maisFrete = venda.modalidadeVenda === ModalidadeVenda.VENDA_MAIS_FRETE;
  const frete = new Prisma.Decimal(Number(venda.freteTotal ?? 0));
  const mercadoria = new Prisma.Decimal(Number(venda.valorMelancia ?? 0));
  return {
    modalidade: maisFrete ? '+ Frete' : 'Colocado',
    valorVenda: (maisFrete ? mercadoria.add(frete) : mercadoria)
      .sub(Number(venda.descontoFinanceiro ?? 0))
      .toNumber(),
    frete: frete.toNumber(),
  };
}

export function assertFreteNaRegraAtual(
  modalidade: ModalidadeVenda,
  mercadoria: Prisma.Decimal.Value,
  frete: Prisma.Decimal.Value,
): void {
  const valor = new Prisma.Decimal(frete);
  if (valor.lt(0)) throw new BadRequestException('Frete inválido');
  if (modalidade === ModalidadeVenda.VENDA_COLOCADA && valor.gt(0) && valor.gte(mercadoria)) {
    throw new BadRequestException('No Colocado o frete já está dentro do preço: ele precisa ser menor que o valor da venda.');
  }
}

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
  regraFrete?: number | null,
): Prisma.Decimal {
  const base = new Prisma.Decimal(mercadoria);
  const f = new Prisma.Decimal(frete);
  if (regraFrete === REGRA_FRETE_ATUAL) {
    const devido = modalidade === ModalidadeVenda.VENDA_MAIS_FRETE ? base : base.sub(f);
    return devido.sub(new Prisma.Decimal(adiantamento));
  }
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

/**
 * Tela anterior à 06IJ.14 tentando criar venda pelas quatro opções antigas.
 * Não vira rejeição no registro de intenções (o banco só aceita dois códigos).
 */
export function telaDesatualizada(): ConflictException {
  return new ConflictException({
    code: 'TELA_DESATUALIZADA',
    message:
      'Esta tela está desatualizada e usa as opções antigas de frete. Atualize a página e registre novamente usando Colocado ou + Frete. Nada foi gravado.',
    error: 'Conflict',
    statusCode: 409,
  });
}
