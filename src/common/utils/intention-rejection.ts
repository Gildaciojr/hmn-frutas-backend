import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';

// Candidates alone never authorize a new intention. Only a committed terminal
// ledger row may carry REJEICAO_DEFINITIVA/novaIntencaoPermitida=true.
export class DuplicateDocumentRejection extends ConflictException {
  readonly rejectionCode = 'NUMERO_DOCUMENTAL_DUPLICADO';
  constructor(message: string) {
    super({ message, error: 'Conflict', statusCode: 409 });
  }
}
export class InsufficientStockRejection extends BadRequestException {
  readonly rejectionCode = 'ESTOQUE_INSUFICIENTE';
  constructor(message: string) {
    super({ message, error: 'Bad Request', statusCode: 400 });
  }
}
export function rejectionCandidate(error: unknown) {
  return error instanceof DuplicateDocumentRejection ||
    error instanceof InsufficientStockRejection
    ? {
        code: error.rejectionCode,
        message: error.message,
        status: error.getStatus(),
      }
    : undefined;
}
export class RejectedIntention extends HttpException {
  constructor(
    body: Record<string, unknown>,
    status: number,
    readonly replayed: boolean,
  ) {
    super(body, status);
  }
}
export enum IntentionClassification {
  REJEICAO_DEFINITIVA = 'REJEICAO_DEFINITIVA',
  CONFLITO_FINGERPRINT = 'CONFLITO_FINGERPRINT',
  CONFLITO_REVISAO = 'CONFLITO_REVISAO',
  INTENCAO_EXPIRADA = 'INTENCAO_EXPIRADA',
  CONCORRENCIA = 'CONCORRENCIA',
  RESULTADO_NAO_CONFIRMADO = 'RESULTADO_NAO_CONFIRMADO',
  FALHA_INTERNA = 'FALHA_INTERNA',
}
