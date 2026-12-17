import { ModalidadeVenda } from '@prisma/client';
import { totalDaVenda } from './venda-modalidade';

describe('totalDaVenda', () => {
  it('venda colocada: mercadoria − frete − adiantamento', () => {
    expect(totalDaVenda(ModalidadeVenda.VENDA_COLOCADA, 30000, 6000, 1000).toString()).toBe('23000');
    expect(totalDaVenda(ModalidadeVenda.VENDA_COLOCADA, '25590', '8000', '1000').toString()).toBe('16590');
    expect(totalDaVenda(ModalidadeVenda.VENDA_COLOCADA, '26535', '4000', '0').toString()).toBe('22535');
  });
  it('venda + frete: mercadoria + frete − adiantamento', () => {
    expect(totalDaVenda(ModalidadeVenda.VENDA_MAIS_FRETE, 24000, 6000, 1000).toString()).toBe('29000');
    expect(totalDaVenda(ModalidadeVenda.VENDA_MAIS_FRETE, 24000, 0, 0).toString()).toBe('24000');
  });
  it('equivalência 1,50 colocada = 1,20 + frete (antes do adiantamento)', () => {
    expect(totalDaVenda(ModalidadeVenda.VENDA_COLOCADA, 30000, 0, 0).toString()).toBe('30000');
    expect(totalDaVenda(ModalidadeVenda.VENDA_MAIS_FRETE, 24000, 6000, 0).toString()).toBe('30000');
  });
});
