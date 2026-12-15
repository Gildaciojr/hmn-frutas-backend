import { historicoDaContraparte } from '../romaneios/romaneios.service';
import { Prisma } from '@prisma/client';
import { projectNegotiatedTitles } from '../common/interceptors/negotiated-title.interceptor';
import { acordoSecao, situacaoFinanceira } from '../romaneios/templates/documento-base';
describe('06-H final: representação sem rateio', () => {
  it('romaneio não divulga acordo histórico de outra contraparte após reversão e mudança cadastral', () => {
    const historico = [{ acordo: { contraparteId: 'anterior' } }, { acordo: { contraparteId: 'atual' } }];
    expect(historicoDaContraparte(historico, 'atual')).toEqual([historico[1]]);
    expect(historico).toHaveLength(2);
  });
  it('projeta estado parcial sem reescrever a origem ou inventar pagamento individual', () => {
    const original = { id:'title', valor:new Prisma.Decimal(1000), valorPago:new Prisma.Decimal(0), valorRestante:new Prisma.Decimal(1000), substituidaPorAcordoId:'agreement' };
    const result = projectNegotiatedTitles(original,new Map([['title',{id:'agreement',label:'Acordo parcialmente pago'}]]));
    expect(result.valorPago.eq(0)).toBe(true);
    expect(result.valorRestante.eq(0)).toBe(true);
    expect(original.valorRestante.eq(1000)).toBe(true);
    expect(result).toMatchObject({ situacaoAcordo:'Acordo parcialmente pago', acordoReferenciaId:'agreement' });
  });
  it('acordo revertido deixa o saldo original disponível', () => {
    const result=projectNegotiatedTitles({id:'title',valorRestante:1000,substituidaPorAcordoId:null},new Map([['title',{id:'old',label:'Acordo revertido'}]]));
    expect(result.valorRestante).toBe(1000);
    expect(result).toMatchObject({situacaoAcordo:'Acordo revertido'});
  });
  it('romaneio individual de acordo com múltiplas operações não repete dinheiro consolidado', () => {
    const acordo={id:'agreement',createdAt:'2026-12-15',estado:'ATIVO',saldoOriginal:2000,desconto:20,acrescimo:0,valorAcordado:1980,titulo:{valorPago:980,valorRestante:1000},_count:{titulos:2}};
    const f=situacaoFinanceira([{valor:1000,valorPago:0,valorRestante:1000,substituidaPorAcordoId:'agreement',substituidaPorAcordo:acordo}],'pagamento','2026-12-15');
    expect(f.pago).toBe(0); expect(f.situacao).toBe('Acordo parcialmente pago');
    const definition=JSON.stringify(acordoSecao(f));
    expect(definition).not.toContain('Pago no acordo');
    expect(definition).not.toContain('980,00');
    expect(definition).toContain('Consulte o acordo completo');
  });
});
