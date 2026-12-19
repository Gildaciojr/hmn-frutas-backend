import {
  documentoInternoDaVenda,
  referenciaDaCarga,
  romaneioVisivel,
} from './referencia-documental';

describe('referência documental da venda', () => {
  it('venda vinculada mostra a folha da carga e guarda o número interno ao lado', () => {
    const venda = { numeroRomaneio: '008986', compraOrigemNumeroFolha: '9330' };
    expect(romaneioVisivel(venda)).toBe('9330');
    expect(referenciaDaCarga(venda)).toBe('9330');
    expect(documentoInternoDaVenda(venda)).toBe('008986');
  });
  it('venda sem compra de origem mostra o próprio romaneio e não inventa documento interno', () => {
    const venda = { numeroRomaneio: '008987', compraOrigemNumeroFolha: null };
    expect(romaneioVisivel(venda)).toBe('008987');
    expect(documentoInternoDaVenda(venda)).toBeNull();
  });
  it('ignora espaços e não repete quando o número interno é igual à folha', () => {
    expect(
      romaneioVisivel({
        numeroRomaneio: ' 1 ',
        compraOrigemNumeroFolha: ' 9330 ',
      }),
    ).toBe('9330');
    expect(
      documentoInternoDaVenda({
        numeroRomaneio: '9330',
        compraOrigemNumeroFolha: '9330',
      }),
    ).toBeNull();
    expect(romaneioVisivel({})).toBeNull();
  });
});
