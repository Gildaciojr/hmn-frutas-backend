import { createHash } from 'node:crypto';

export const CHAVE_OPERACAO =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/**
 * Identidade durável de uma operação: chave primária da linha de auditoria (imutável por trigger),
 * gravada na mesma transação do registro. A mesma chave do mesmo operador nunca registra duas vezes.
 */
export function identidadeDuravel(
  entidade: string,
  atorId: string,
  chave: string,
): string {
  const hash = sha256(`${entidade}:${atorId}:${chave.toLowerCase()}`);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join('-');
}
