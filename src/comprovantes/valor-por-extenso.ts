import { Prisma } from '@prisma/client';

const UNIDADES = [
  'zero',
  'um',
  'dois',
  'três',
  'quatro',
  'cinco',
  'seis',
  'sete',
  'oito',
  'nove',
  'dez',
  'onze',
  'doze',
  'treze',
  'quatorze',
  'quinze',
  'dezesseis',
  'dezessete',
  'dezoito',
  'dezenove',
];
const DEZENAS = [
  '',
  '',
  'vinte',
  'trinta',
  'quarenta',
  'cinquenta',
  'sessenta',
  'setenta',
  'oitenta',
  'noventa',
];
const CENTENAS = [
  '',
  'cento',
  'duzentos',
  'trezentos',
  'quatrocentos',
  'quinhentos',
  'seiscentos',
  'setecentos',
  'oitocentos',
  'novecentos',
];
const ESCALAS: [singular: string, plural: string][] = [
  ['', ''],
  ['mil', 'mil'],
  ['milhão', 'milhões'],
  ['bilhão', 'bilhões'],
];

function ateMil(n: number): string {
  if (n === 100) return 'cem';
  const partes: string[] = [];
  if (n >= 100) partes.push(CENTENAS[Math.floor(n / 100)]);
  const resto = n % 100;
  if (resto > 0 && resto < 20) partes.push(UNIDADES[resto]);
  else if (resto >= 20) {
    partes.push(DEZENAS[Math.floor(resto / 10)]);
    if (resto % 10) partes.push(UNIDADES[resto % 10]);
  }
  return partes.join(' e ');
}

function inteiro(n: number): string {
  if (n === 0) return UNIDADES[0];
  const grupos: { valor: number; texto: string }[] = [];
  for (
    let escala = 0, resto = n;
    resto > 0;
    escala++, resto = Math.floor(resto / 1000)
  ) {
    const valor = resto % 1000;
    if (!valor) continue;
    const nome = ESCALAS[escala][valor === 1 ? 0 : 1];
    // "mil", e não "um mil".
    const texto =
      escala === 1 && valor === 1
        ? nome
        : [ateMil(valor), nome].filter(Boolean).join(' ');
    grupos.unshift({ valor, texto });
  }
  return grupos
    .map(({ valor, texto }, i) => {
      if (i === 0) return texto;
      const ultimo = i === grupos.length - 1;
      return (
        (ultimo && (valor < 100 || valor % 100 === 0) ? ' e ' : ', ') + texto
      );
    })
    .join('');
}

/** Valor monetário em reais escrito por extenso, em português. */
export function valorPorExtenso(valor: Prisma.Decimal): string {
  const centavosTotais = valor.abs().mul(100).toDecimalPlaces(0).toNumber();
  const reais = Math.floor(centavosTotais / 100);
  const centavos = centavosTotais % 100;
  const partes: string[] = [];
  if (reais > 0 || centavos === 0) {
    const de = reais >= 1_000_000 && reais % 1_000_000 === 0 ? ' de' : '';
    partes.push(`${inteiro(reais)}${de} ${reais === 1 ? 'real' : 'reais'}`);
  }
  if (centavos > 0)
    partes.push(
      `${inteiro(centavos)} ${centavos === 1 ? 'centavo' : 'centavos'}`,
    );
  return partes.join(' e ');
}
