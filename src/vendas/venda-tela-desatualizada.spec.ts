import { rejectionCandidate } from '../common/utils/intention-rejection';
import { telaDesatualizada } from './venda-modalidade';

describe('tela anterior à 06IJ.14', () => {
  it('é recusada com orientação para atualizar, sem gravar rejeição no banco', () => {
    const erro = telaDesatualizada();
    expect(erro.getStatus()).toBe(409);
    expect(erro.getResponse()).toMatchObject({ code: 'TELA_DESATUALIZADA' });
    expect(erro.message).toContain('Atualize a página');
    expect(rejectionCandidate(erro)).toBeUndefined();
  });
});
