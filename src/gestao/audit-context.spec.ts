import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { auditContext, requireAuditReason } from './audit-context';
import {
  commercialValue,
  ConfirmacaoComercial,
} from '../common/utils/commercial-confirmation';
describe('06-I audit context and explicit commercial reason', () => {
  it('keeps simultaneous authenticated actors isolated across asynchronous work', async () => {
    const values = await Promise.all(
      ['actor-a', 'actor-b'].map((atorId) =>
        auditContext.run(
          { atorId, motivo: 'Motivo ' + atorId, chave: atorId },
          async () => {
            await Promise.resolve();
            return auditContext.getStore();
          },
        ),
      ),
    );
    expect(values.map((v) => v?.atorId)).toEqual(['actor-a', 'actor-b']);
    expect(auditContext.getStore()).toBeUndefined();
  });
  it('rejects an actual commercial revision without a reason in authenticated requests', () => {
    expect(() =>
      auditContext.run({ atorId: 'actor', motivo: ' ', chave: 'key' }, () =>
        commercialValue({
          confirmation: ConfirmacaoComercial.RECALCULAR,
          previous: new Prisma.Decimal(100),
          calculated: new Prisma.Decimal(120),
          changed: true,
        }),
      ),
    ).toThrow(BadRequestException);
  });
  it('preserves negotiated amounts on metadata-only changes without demanding a reason', () => {
    const value = auditContext.run(
      { atorId: 'actor', motivo: '', chave: 'key' },
      () =>
        commercialValue({
          previous: new Prisma.Decimal(98),
          calculated: new Prisma.Decimal(100),
          changed: false,
        }),
    );
    expect(value.eq(98)).toBe(true);
  });
  it('accepts explicit reason and does not leak its scope after the operation', () => {
    expect(
      auditContext
        .run({ atorId: 'actor', motivo: 'Preço corrigido', chave: 'key' }, () =>
          commercialValue({
            confirmation: ConfirmacaoComercial.NEGOCIAR,
            previous: new Prisma.Decimal(100),
            calculated: new Prisma.Decimal(100),
            supplied: 98,
            changed: false,
          }),
        )
        .eq(98),
    ).toBe(true);
    expect(() => requireAuditReason()).not.toThrow();
  });
});
