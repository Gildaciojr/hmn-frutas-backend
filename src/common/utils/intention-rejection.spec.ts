import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  DuplicateDocumentRejection,
  InsufficientStockRejection,
  rejectionCandidate,
} from './intention-rejection';
describe('D01 explicit rejection candidates', () => {
  it.each([
    new BadRequestException('Estoque insuficiente'),
    new ConflictException('Número do pedido já existe'),
    new ConflictException({ code: 'OPERACAO_DESATUALIZADA' }),
    new InternalServerErrorException(),
    new Error('timeout'),
  ])('never infers terminal rejection from status/message %p', (error) => {
    expect(rejectionCandidate(error)).toBeUndefined();
  });
  it('recognizes explicit domain candidates without claiming durable proof', () => {
    const document = new DuplicateDocumentRejection(
        'Número do pedido já existe',
      ),
      stock = new InsufficientStockRejection('Limite global excedido');
    expect(rejectionCandidate(document)).toEqual({
      code: 'NUMERO_DOCUMENTAL_DUPLICADO',
      message: document.message,
      status: 409,
    });
    expect(rejectionCandidate(stock)?.status).toBe(400);
    expect(document.getResponse()).not.toHaveProperty(
      'intencao.novaIntencaoPermitida',
      true,
    );
  });
});
