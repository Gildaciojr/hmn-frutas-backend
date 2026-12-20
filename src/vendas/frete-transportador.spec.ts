import { Prisma, ResponsabilidadeFrete } from '@prisma/client';
import { custoPrevistoDoFrete } from './frete-transportador.service';

describe('custo previsto do frete assumido pela HMN', () => {
  const venda = (
    responsabilidadeFrete: ResponsabilidadeFrete | null,
    frete: number | null,
    custo: number | null,
  ) => ({
    responsabilidadeFrete,
    freteTotal: frete === null ? null : new Prisma.Decimal(frete),
    custoFreteTransportador: custo === null ? null : new Prisma.Decimal(custo),
  });
  it('empresa paga: o custo previsto é o valor do frete', () => {
    expect(
      custoPrevistoDoFrete(
        venda(ResponsabilidadeFrete.EMPRESA_PAGA, 2000, null),
      ).toNumber(),
    ).toBe(2000);
  });
  it('empresa cobra do cliente: o custo previsto é o custo do transportador, não o valor cobrado', () => {
    expect(
      custoPrevistoDoFrete(
        venda(ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE, 2000, 1500),
      ).toNumber(),
    ).toBe(1500);
    expect(
      custoPrevistoDoFrete(
        venda(ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE, 2000, null),
      ).toNumber(),
    ).toBe(0);
  });
  it('sem frete, cliente paga direto e venda legada não geram custo da HMN', () => {
    for (const r of [
      ResponsabilidadeFrete.SEM_FRETE,
      ResponsabilidadeFrete.CLIENTE_PAGA_TRANSPORTADOR,
      null,
    ]) {
      expect(custoPrevistoDoFrete(venda(r, 2000, 1500)).toNumber()).toBe(0);
    }
  });
});
