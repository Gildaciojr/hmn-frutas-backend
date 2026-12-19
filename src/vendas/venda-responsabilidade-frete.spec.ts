import { BadRequestException } from '@nestjs/common';
import { ModalidadeVenda, ResponsabilidadeFrete } from '@prisma/client';
import { assertResponsabilidadeFrete, totalDaVenda } from './venda-modalidade';

describe('responsabilidade pelo frete (mercadoria 20.000, frete 2.000)', () => {
  const total = (
    r: ResponsabilidadeFrete | null,
    m: ModalidadeVenda = ModalidadeVenda.VENDA_COLOCADA,
  ) =>
    totalDaVenda(
      m,
      20000,
      r === ResponsabilidadeFrete.SEM_FRETE ? 0 : 2000,
      0,
      r,
    ).toNumber();
  it('só "empresa cobra do cliente" altera o título', () => {
    expect(total(ResponsabilidadeFrete.SEM_FRETE)).toBe(20000);
    expect(total(ResponsabilidadeFrete.CLIENTE_PAGA_TRANSPORTADOR)).toBe(20000);
    expect(total(ResponsabilidadeFrete.EMPRESA_PAGA)).toBe(20000);
    expect(total(ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE)).toBe(22000);
  });
  it('a modalidade legada não interfere quando há responsabilidade', () => {
    expect(
      total(
        ResponsabilidadeFrete.EMPRESA_PAGA,
        ModalidadeVenda.VENDA_MAIS_FRETE,
      ),
    ).toBe(20000);
  });
  it('sem responsabilidade mantém a regra legada', () => {
    expect(total(null)).toBe(18000);
    expect(total(null, ModalidadeVenda.VENDA_MAIS_FRETE)).toBe(22000);
  });
  it('valida frete e custo do transportador', () => {
    expect(() =>
      assertResponsabilidadeFrete(ResponsabilidadeFrete.SEM_FRETE, 100),
    ).toThrow(BadRequestException);
    expect(() =>
      assertResponsabilidadeFrete(ResponsabilidadeFrete.EMPRESA_PAGA, 0),
    ).toThrow(BadRequestException);
    expect(() =>
      assertResponsabilidadeFrete(ResponsabilidadeFrete.EMPRESA_PAGA, 2000, 10),
    ).toThrow(BadRequestException);
    expect(() =>
      assertResponsabilidadeFrete(
        ResponsabilidadeFrete.EMPRESA_COBRA_DO_CLIENTE,
        2000,
        1500,
      ),
    ).not.toThrow();
    expect(() => assertResponsabilidadeFrete(null, 0)).not.toThrow();
  });
});
