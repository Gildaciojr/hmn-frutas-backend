import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  contraparteDoPagamento,
  nomeNoCadastro,
  numeroComprovante,
  observacaoPublica,
  operacoesDoAcordo,
  quitacaoDoPagamento,
  referenciaDoPagamento,
  situacaoDoPagamento,
  textoImprimivel,
  type PagamentoComprovante,
} from './comprovante';
import {
  buildComprovanteTemplate,
  type DadosComprovante,
} from './comprovante.template';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ComprovantesController } from './comprovantes.controller';
import { EmitirComprovanteDto } from './dto';
import { valorPorExtenso } from './valor-por-extenso';

const dec = (valor: number | string) => new Prisma.Decimal(valor);
const ID = 'b0329c4d-b3ce-4544-b304-3f7e09e042c1';
const joao = {
  id: 'f1',
  nome: 'João',
  sobrenome: 'Silva',
  telefone: '62999990000',
};
const mercado = { id: 'c1', nome: 'Mercado Central', telefone: '11988880000' };

type Titulo = PagamentoComprovante['transacao'];
function pagamento(
  titulo: Partial<Titulo> = {},
  extra: Partial<PagamentoComprovante> = {},
): PagamentoComprovante {
  return {
    id: ID,
    valor: dec(100),
    valorRestanteApos: dec(0),
    createdAt: new Date('2026-12-20T12:00:00Z'),
    observacoes: null,
    cliente: null,
    fornecedor: null,
    transacao: {
      tipo: 'SAIDA',
      statusFinanceiro: 'PAGO',
      valorBaixado: dec(0),
      baixadoEm: null,
      descricao: 'Descrição do título',
      cliente: null,
      fornecedor: null,
      compra: null,
      venda: null,
      acordoOrigem: null,
      ...titulo,
    },
    ...extra,
  } as PagamentoComprovante;
}

describe('valor por extenso', () => {
  it.each([
    [0, 'zero reais'],
    [0.01, 'um centavo'],
    [1, 'um real'],
    [100, 'cem reais'],
    [101.5, 'cento e um reais e cinquenta centavos'],
    [1000, 'mil reais'],
    [
      1234.56,
      'mil, duzentos e trinta e quatro reais e cinquenta e seis centavos',
    ],
    [12500.5, 'doze mil e quinhentos reais e cinquenta centavos'],
    [1000000, 'um milhão de reais'],
    [2000001, 'dois milhões e um reais'],
    [
      9999999999.99,
      'nove bilhões, novecentos e noventa e nove milhões, novecentos e noventa e nove mil, novecentos e noventa e nove reais e noventa e nove centavos',
    ],
  ])('%s', (valor, esperado) => {
    expect(valorPorExtenso(dec(valor))).toBe(esperado);
  });
});

describe('identificação', () => {
  it('é estável e distingue pagamento, recebimento e estorno', () => {
    expect(numeroComprovante('PAG', ID)).toBe('PAG-B032-9C4D-B3CE');
    expect(numeroComprovante('PAG', ID)).toBe(numeroComprovante('PAG', ID));
    expect(numeroComprovante('EST', ID)).toBe('EST-B032-9C4D-B3CE');
  });
});

describe('contraparte', () => {
  it('usa a pessoa gravada no lançamento, mesmo se o titular do título mudou', () => {
    const p = pagamento(
      { fornecedor: { ...joao, id: 'f2', nome: 'Outro' } },
      { fornecedor: joao },
    );
    expect(contraparteDoPagamento(p)).toMatchObject({
      id: 'f1',
      tipo: 'FORNECEDOR',
      nome: 'João Silva',
    });
  });
  it('compra com cliente vinculado paga o fornecedor; venda recebe do cliente', () => {
    const pessoas = { fornecedor: joao, cliente: mercado };
    expect(contraparteDoPagamento(pagamento({}, pessoas))?.tipo).toBe(
      'FORNECEDOR',
    );
    expect(
      contraparteDoPagamento(pagamento({ tipo: 'ENTRADA' }, pessoas))?.tipo,
    ).toBe('CLIENTE');
  });
  it('lançamento antigo sem pessoa usa o título; sem ninguém não há comprovante', () => {
    expect(contraparteDoPagamento(pagamento({ cliente: mercado }))?.nome).toBe(
      'Mercado Central',
    );
    expect(contraparteDoPagamento(pagamento())).toBeNull();
  });
});

describe('nome na data do pagamento', () => {
  it('lê o retrato auditado e ignora retrato sem nome', () => {
    expect(nomeNoCadastro({ nome: 'João', sobrenome: 'Silva' })).toBe(
      'João Silva',
    );
    expect(nomeNoCadastro({ nome: 'Mercado', sobrenome: null })).toBe(
      'Mercado',
    );
    expect(nomeNoCadastro({ telefone: '1' })).toBeNull();
    expect(nomeNoCadastro(null)).toBeNull();
  });
});

describe('referência, quitação e situação', () => {
  it('traz folha, romaneio e acordo', () => {
    const compra = {
      numeroFolha: ' 5377 ',
      status: 'FECHADA',
      clienteNomeSnapshot: '',
    } as Titulo['compra'];
    expect(referenciaDoPagamento(pagamento({ compra }))).toBe(
      'Compra · Folha 5377',
    );
    const acordo = pagamento({
      acordoOrigem: {
        id: 'abcdef12-0000-4000-8000-000000000000',
        titulos: [{ transacao: { descricao: null, compra, venda: null } }],
      },
    });
    expect(referenciaDoPagamento(acordo)).toBe('Acordo financeiro ABCDEF12');
    expect(operacoesDoAcordo(acordo)).toEqual(['Compra · Folha 5377']);
  });
  it('diferencia parcial, integral e quitação pelo saldo gravado no pagamento', () => {
    expect(
      quitacaoDoPagamento(pagamento({}, { valorRestanteApos: dec(1) }), dec(0)),
    ).toBe('PARCIAL');
    expect(quitacaoDoPagamento(pagamento(), dec(0))).toBe('INTEGRAL');
    expect(quitacaoDoPagamento(pagamento(), dec(50))).toBe('QUITACAO');
    expect(
      quitacaoDoPagamento(
        pagamento({
          valorBaixado: dec(10),
          baixadoEm: new Date('2026-12-19T00:00:00Z'),
        }),
        dec(0),
      ),
    ).toBe('QUITACAO');
  });
  it('estornado e título cancelado nunca são válidos', () => {
    expect(situacaoDoPagamento(pagamento(), false)).toBe('VALIDO');
    expect(situacaoDoPagamento(pagamento(), true)).toBe('ESTORNADO');
    expect(
      situacaoDoPagamento(pagamento({ statusFinanceiro: 'CANCELADO' }), false),
    ).toBe('CANCELADO');
  });
});

describe('texto externo', () => {
  it('remove marcação técnica, emojis e caracteres de controle', () => {
    expect(observacaoPublica(`Pago 🍉 ok\n[HMN-PAG:${ID}]`)).toBe('Pago ok');
    expect(textoImprimivel('Conceição\u0007 – R$ 5')).toBe('Conceição – R$ 5');
    expect(observacaoPublica(null)).toBe('');
  });
});

describe('documento', () => {
  const linha = {
    numero: 'PAG-1',
    referencia: 'Compra · Folha 1',
    valor: dec(100),
    quitacao: 'INTEGRAL',
    situacao: 'VALIDO',
    estornadoEm: null,
  } as const;
  const dados: DadosComprovante = {
    tipo: 'PAGAMENTO',
    numero: 'PAG-1',
    natureza: 'PAGAMENTO',
    situacao: 'VALIDO',
    contraparte: 'João Silva',
    valor: dec(100),
    efetuadoEm: new Date('2026-12-25T02:59:00Z'),
    formaPagamento: 'PIX',
    lancamentos: [linha],
    operacoesDoAcordo: [],
    observacoes: null,
    operacaoComercialCancelada: false,
  };
  const gerar = (extra: Partial<DadosComprovante> = {}) => {
    const doc = buildComprovanteTemplate(
      { ...dados, ...extra },
      new Date('2026-12-30T12:00:00Z'),
    );
    return { doc, texto: JSON.stringify(doc.content).replace(/\u00a0/g, ' ') };
  };

  it('separa a data do pagamento da emissão, no fuso de São Paulo', () => {
    const { doc, texto } = gerar();
    expect(texto).toContain('24/12/2026, 23:59');
    expect(texto).toContain('Emitido em 30/12/2026, 09:00');
    expect(texto).toContain(
      'HMN FRUTAS — Transparência e confiança em cada negociação.',
    );
    expect(texto).not.toMatch(/fiscal|bancário/i);
    expect(texto).not.toContain('COMPOSIÇÃO');
    expect(doc.watermark).toBeUndefined();
  });
  it('mostra a composição e avisa quando há lançamento fora do total', () => {
    const { texto } = gerar({
      lancamentos: [
        linha,
        { ...linha, numero: 'PAG-2', valor: dec(40), situacao: 'ESTORNADO' },
      ],
    });
    expect(texto).toContain('COMPOSIÇÃO · 2 LANÇAMENTOS');
    expect(texto).toContain('não compõe o valor total');
  });
  it.each(['ESTORNADO', 'CANCELADO'] as const)(
    'marca o documento histórico como %s',
    (situacao) => {
      const { doc, texto } = gerar({ situacao });
      expect(doc.watermark).toMatchObject({ text: situacao });
      if (situacao === 'CANCELADO')
        expect(texto).toContain('sem validade como comprovante');
      else {
        expect(texto).toContain('Pagamento estornado.');
        expect(texto).not.toMatch(/sem validade|Documento histórico/);
      }
      expect(texto).not.toContain('REGISTRO CONFIRMADO');
    },
  );
  it('informa no original quando ocorreu o estorno e qual é o documento', () => {
    const efetuadoEm = new Date('2026-12-30T13:05:00Z');
    for (const [natureza, nome] of [
      ['PAGAMENTO', 'Pagamento'],
      ['RECEBIMENTO', 'Recebimento'],
    ] as const) {
      const { doc, texto } = gerar({
        natureza,
        tipo: natureza,
        situacao: 'ESTORNADO',
        estorno: { numero: 'EST-9', efetuadoEm },
      });
      expect(texto).toContain(
        `${nome} estornado em 30/12/2026, 10:05. Referência do estorno: EST-9.`,
      );
      expect(doc.watermark).toMatchObject({ text: 'ESTORNADO' });
      expect(texto).toContain('lineThrough');
    }
    const conjunto = gerar({
      situacao: 'ESTORNADO',
      lancamentos: [
        { ...linha, situacao: 'ESTORNADO', estornadoEm: efetuadoEm },
        {
          ...linha,
          situacao: 'ESTORNADO',
          estornadoEm: new Date('2026-12-31T15:00:00Z'),
        },
      ],
    });
    expect(conjunto.texto).toContain(
      'Pagamento estornado em 31/12/2026, 12:00.',
    );
  });
  it('vincula o estorno ao documento original', () => {
    const { texto } = gerar({
      tipo: 'ESTORNO',
      numero: 'EST-9',
      situacao: 'ESTORNADO',
      original: { numero: 'PAG-1', efetuadoEm: dados.efetuadoEm },
    });
    expect(texto).toContain('COMPROVANTE DE ESTORNO');
    expect(texto).toContain(
      'Estorno financeiro registrado em 24/12/2026, 23:59, referente ao comprovante PAG-1.',
    );
    expect(texto).not.toMatch(/deixou de valer|devolução/i);
  });
});

describe('acesso', () => {
  it('todas as rotas exigem autenticação', () => {
    expect(Reflect.getMetadata('__guards__', ComprovantesController)).toContain(
      JwtAuthGuard,
    );
  });
});

describe('opções de emissão', () => {
  const erros = (corpo: object) =>
    validate(plainToInstance(EmitirComprovanteDto, corpo), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
  it('aceita só apresentação e recusa valores vindos da tela', async () => {
    expect(await erros({ escopo: 'OPERACAO', observacoes: 'sim' })).toEqual([]);
    expect(await erros({ escopo: 'TUDO' })).toHaveLength(1);
    expect(await erros({ valor: 10 })).toHaveLength(1);
  });
});
