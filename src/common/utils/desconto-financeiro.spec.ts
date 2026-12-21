import { ModalidadeVenda, Prisma } from '@prisma/client';
import { composicaoFrete, totalDaVenda } from '../../vendas/venda-modalidade';
import { rotuloQualidade } from '../../romaneios/templates/documento-base';
import { aplicarDesconto, descontoInformado } from './desconto-financeiro';

const d = (v: number) => new Prisma.Decimal(v);

describe('desconto financeiro 06IJ.15', () => {
  it('19.587,20 com 87,20 resulta em 19.500,00', () => {
    expect(
      aplicarDesconto(d(19587.2), descontoInformado(87.2)).toNumber(),
    ).toBe(19500);
  });

  it.each([
    [ModalidadeVenda.VENDA_MAIS_FRETE, 45864, 36432],
    [ModalidadeVenda.VENDA_COLOCADA, 36432, 27000],
  ])(
    '%s: total comercial e valor a receber',
    (modalidade, valorVenda, devido) => {
      const comercial = totalDaVenda(modalidade, 36920, 9432, 0, null, 2);
      expect(aplicarDesconto(comercial, d(488)).toNumber()).toBe(devido);
      expect(
        composicaoFrete({
          regraFrete: 2,
          modalidadeVenda: modalidade,
          valorMelancia: 36920,
          freteTotal: 9432,
          descontoFinanceiro: 488,
        }),
      ).toMatchObject({ valorVenda, frete: 9432 });
    },
  );

  it('omitido preserva o persistido; zero ou nulo remove', () => {
    expect(descontoInformado(undefined, d(10)).toNumber()).toBe(10);
    expect(descontoInformado(0, d(10)).toNumber()).toBe(0);
    expect(descontoInformado(null, d(10)).toNumber()).toBe(0);
  });

  it('recusa negativo, três casas e desconto que zere o título', () => {
    expect(() => descontoInformado(-1)).toThrow();
    expect(() => descontoInformado(1.005)).toThrow();
    expect(() => aplicarDesconto(d(100), d(100))).toThrow();
    expect(() => aplicarDesconto(d(100), d(101))).toThrow();
  });

  it('qualidade registrada, sem inventar', () => {
    expect(
      ['GRAUDA', 'MEDIA', 'MIUDA', 'Especial', '', null].map(rotuloQualidade),
    ).toEqual(['Graúda', 'Média', 'Miúda', 'Especial', null, null]);
  });
});
