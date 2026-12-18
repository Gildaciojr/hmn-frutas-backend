import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ConsultarHistoricoPagamentosDto,
  EstornarPagamentosDto,
} from './dto/estorno-pagamento.dto';
import {
  EstornoPagamentoService,
  marcaEstornoId,
  operacaoEstornoId,
} from './estorno-pagamento.service';
import type { PrismaService } from '../prisma/prisma.service';

const PAGAMENTO = '00000000-0000-4000-8000-00000000000a';
const OUTRO = '00000000-0000-4000-8000-00000000000b';
const ATOR = '00000000-0000-4000-8000-0000000000d1';
const CHAVE = '00000000-0000-4000-8000-0000000000e1';

function servico(role: Role | null) {
  const prisma = {
    user: { findUnique: () => Promise.resolve(role ? { role } : null) },
  } as unknown as PrismaService;
  return new EstornoPagamentoService(prisma);
}

const corpo = (extra: Partial<EstornarPagamentosDto> = {}) =>
  plainToInstance(EstornarPagamentosDto, {
    pagamentoIds: [PAGAMENTO],
    motivo: '  Valor lançado por engano  ',
    confirmacao: true,
    ...extra,
  });

describe('estorno de pagamentos: regras que não dependem do banco', () => {
  it('a identidade da marca é estável por pagamento e distinta entre pagamentos', () => {
    expect(marcaEstornoId(PAGAMENTO)).toBe(marcaEstornoId(PAGAMENTO));
    expect(marcaEstornoId(PAGAMENTO)).not.toBe(marcaEstornoId(OUTRO));
  });

  it('a identidade da operação depende do usuário e da chave', () => {
    expect(operacaoEstornoId(ATOR, CHAVE)).toBe(
      operacaoEstornoId(ATOR, CHAVE.toUpperCase()),
    );
    expect(operacaoEstornoId(ATOR, CHAVE)).not.toBe(
      operacaoEstornoId(OUTRO, CHAVE),
    );
  });

  it('somente o proprietário passa pela autorização do servidor', async () => {
    await expect(
      servico(Role.ADMIN).exigirProprietario(ATOR),
    ).resolves.toBeUndefined();
    await expect(
      servico(Role.USER).exigirProprietario(ATOR),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(servico(null).exigirProprietario(ATOR)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('exige Idempotency-Key, chave válida e confirmação antes de qualquer consulta', async () => {
    const s = servico(Role.ADMIN);
    const ator = { id: ATOR, nome: 'Proprietário' };
    await expect(s.estornar(corpo(), ator, undefined)).rejects.toBeInstanceOf(
      HttpException,
    );
    await expect(s.estornar(corpo(), ator, 'abc')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      s.estornar(corpo({ confirmacao: false }), ator, CHAVE),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('o operador é recusado antes de qualquer gravação', async () => {
    await expect(
      servico(Role.USER).estornar(
        corpo(),
        { id: ATOR, nome: 'Operador' },
        CHAVE,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('valida motivo, quantidade e formato dos identificadores', async () => {
    expect((await validate(corpo())).length).toBe(0);
    expect(corpo().motivo).toBe('Valor lançado por engano');
    expect((await validate(corpo({ motivo: '   ' }))).length).toBeGreaterThan(
      0,
    );
    expect(
      (await validate(corpo({ pagamentoIds: [] }))).length,
    ).toBeGreaterThan(0);
    expect(
      (await validate(corpo({ pagamentoIds: ['x'] }))).length,
    ).toBeGreaterThan(0);
    expect(
      (await validate(corpo({ confirmacao: false }))).length,
    ).toBeGreaterThan(0);
  });

  it('o histórico aceita filtros opcionais e rejeita datas e limites inválidos', async () => {
    const valido = plainToInstance(ConsultarHistoricoPagamentosDto, {
      cargaId: PAGAMENTO,
      de: '2026-12-01',
      limite: '20',
    });
    expect((await validate(valido)).length).toBe(0);
    expect(valido.limite).toBe(20);
    const invalido = plainToInstance(ConsultarHistoricoPagamentosDto, {
      de: '01/12/2026',
      limite: '500',
    });
    expect((await validate(invalido)).length).toBe(2);
  });
});
