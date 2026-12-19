/**
 * Referência documental visível de uma venda.
 * Venda vinculada a uma compra mostra a folha da carga de origem (ex.: FOLHA 9330 → ROMANEIO 9330).
 * O número interno do romaneio (único, vindo da sequência) continua identificando cada venda individualmente.
 */
export interface DadosReferenciaVenda {
  numeroRomaneio?: string | null;
  numeroPedido?: string | null;
  compraOrigemNumeroFolha?: string | null;
}

const texto = (valor?: string | null): string => (valor ?? '').trim();

export function referenciaDaCarga(venda: DadosReferenciaVenda): string | null {
  return texto(venda.compraOrigemNumeroFolha) || null;
}

/** Número exibido como "Romaneio": a folha da carga quando existe; senão o número interno. */
export function romaneioVisivel(venda: DadosReferenciaVenda): string | null {
  return referenciaDaCarga(venda) ?? (texto(venda.numeroRomaneio) || null);
}

/** Identificação interna da venda, mostrada ao lado quando difere da referência da carga. */
export function documentoInternoDaVenda(
  venda: DadosReferenciaVenda,
): string | null {
  const carga = referenciaDaCarga(venda);
  const interno = texto(venda.numeroRomaneio);
  return carga && interno && interno !== carga ? interno : null;
}
