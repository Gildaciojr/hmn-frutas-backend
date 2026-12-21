import { ModalidadeVenda } from '@prisma/client';
import {
  assertFreteNaRegraAtual,
  composicaoFrete,
  REGRA_FRETE_ATUAL,
  totalDaVenda,
} from './venda-modalidade';

describe('regra 06IJ.14: 36.920 com frete de 9.432', () => {
  const devido = (m: ModalidadeVenda) =>
    totalDaVenda(m, 36920, 9432, 0, null, REGRA_FRETE_ATUAL).toNumber();
  const composicao = (m: ModalidadeVenda) =>
    composicaoFrete({
      regraFrete: REGRA_FRETE_ATUAL,
      modalidadeVenda: m,
      valorMelancia: 36920,
      freteTotal: 9432,
    });

  it('+ Frete: deve o preço informado; o total comercial soma o frete', () => {
    expect(devido(ModalidadeVenda.VENDA_MAIS_FRETE)).toBe(36920);
    expect(composicao(ModalidadeVenda.VENDA_MAIS_FRETE)).toEqual({
      modalidade: '+ Frete',
      valorVenda: 46352,
      frete: 9432,
    });
  });
  it('Colocado: deve o preço menos o frete', () => {
    expect(devido(ModalidadeVenda.VENDA_COLOCADA)).toBe(27488);
    expect(composicao(ModalidadeVenda.VENDA_COLOCADA)).toEqual({
      modalidade: 'Colocado',
      valorVenda: 36920,
      frete: 9432,
    });
  });
  it('vendas sem a marca seguem a regra anterior', () => {
    expect(
      totalDaVenda(ModalidadeVenda.VENDA_MAIS_FRETE, 36920, 9432, 0).toNumber(),
    ).toBe(46352);
    expect(
      composicaoFrete({
        regraFrete: null,
        valorMelancia: 36920,
        freteTotal: 9432,
      }),
    ).toBeNull();
  });
  it('recusa frete negativo ou não menor que o valor no Colocado', () => {
    expect(() =>
      assertFreteNaRegraAtual(ModalidadeVenda.VENDA_COLOCADA, 100, -1),
    ).toThrow();
    expect(() =>
      assertFreteNaRegraAtual(ModalidadeVenda.VENDA_COLOCADA, 100, 100),
    ).toThrow();
    expect(() =>
      assertFreteNaRegraAtual(ModalidadeVenda.VENDA_MAIS_FRETE, 100, 100),
    ).not.toThrow();
  });
});
