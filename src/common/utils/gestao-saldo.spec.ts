import { Prisma, StatusFinanceiro } from '@prisma/client';
import { financialProjection, paymentStatus } from '../../financeiro/financial-state';

const d = (value: number) => new Prisma.Decimal(value);

describe('06IJ.9 — projeção financeira com baixa e excedente', () => {
  it.each([
    [25000, 12000, 13000, 0, StatusFinanceiro.PARCIAL],
    [18000, 12000, 6000, 0, StatusFinanceiro.PARCIAL],
    [15000, 12000, 3000, 0, StatusFinanceiro.PARCIAL],
    [12000, 12000, 0, 0, StatusFinanceiro.PAGO],
    [10000, 12000, 0, 2000, StatusFinanceiro.PAGO],
  ])('valor corrigido %s com 12.000 recebidos', (valor, pago, restante, excedente, status) => {
    const result = financialProjection(d(valor), d(pago));
    expect(result.valorRestante.toNumber()).toBe(restante);
    expect(result.valorExcedente.toNumber()).toBe(excedente);
    expect(result.statusFinanceiro).toBe(status);
    expect(result.valorPago.toNumber()).toBe(pago);
  });

  it('saldo baixado nunca vira PAGO e preserva o caixa realizado', () => {
    const result = financialProjection(d(20000), d(12000), d(8000));
    expect(result.statusFinanceiro).toBe(StatusFinanceiro.BAIXADO);
    expect(result.valorRestante.toNumber()).toBe(0);
    expect(result.valorPago.toNumber()).toBe(12000);
    expect(result.valorBaixado.toNumber()).toBe(8000);
  });

  it('baixa sem nenhum recebimento continua sendo baixa, não pagamento', () => {
    const result = financialProjection(d(20000), d(0), d(20000));
    expect(result.statusFinanceiro).toBe(StatusFinanceiro.BAIXADO);
    expect(paymentStatus(result.statusFinanceiro, result.valorPago)).toBe('PENDENTE');
    expect(paymentStatus(StatusFinanceiro.BAIXADO, d(12000))).toBe('PARCIAL');
  });

  it('venda paga e corrigida para cima reabre saldo sem criar caixa', () => {
    const result = financialProjection(d(22000), d(20000));
    expect(result.valorRestante.toNumber()).toBe(2000);
    expect(result.statusFinanceiro).toBe(StatusFinanceiro.PARCIAL);
    expect(result.valorPago.toNumber()).toBe(20000);
  });
});
