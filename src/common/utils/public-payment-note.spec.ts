import { publicPaymentNote } from './public-payment-note';
describe('05F public payment notes',()=>{
 it('removes only well formed technical references and preserves the commercial note',()=>{const id='c190f781-8acb-4e6e-bf20-8f7dd16f7df0';expect(publicPaymentNote(`Pagamento na entrega\n[HMN-PAG:${id}]`)).toBe('Pagamento na entrega');expect(publicPaymentNote(`[HMN-PAG:${id}]`)).toBe('');});
 it('keeps unrelated notes and supports null',()=>{expect(publicPaymentNote('Referência comercial ABC')).toBe('Referência comercial ABC');expect(publicPaymentNote(null)).toBe('');expect(publicPaymentNote('[HMN-PAG:referência não técnica]')).toContain('referência não técnica');});
});
