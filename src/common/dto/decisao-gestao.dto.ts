import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { VersionedOperationDto } from './versao-esperada.dto';

/** Efeito físico do cancelamento: independente do status comercial. */
export enum RetornoEstoque {
  RETORNAR = 'RETORNAR',
  NAO_RETORNAR = 'NAO_RETORNAR',
}

/** Destino do saldo financeiro em aberto: baixa sem caixa ou manutenção do título cobrável. */
export enum SaldoFinanceiro {
  ENCERRAR = 'ENCERRAR',
  MANTER = 'MANTER',
}

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);

export class DecisaoCancelamentoDto extends VersionedOperationDto {
  @IsOptional() @IsEnum(RetornoEstoque) retornoEstoque?: RetornoEstoque;
  @IsOptional() @IsEnum(SaldoFinanceiro) saldoFinanceiro?: SaldoFinanceiro;
}

export class EncerrarSaldoDto extends VersionedOperationDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) motivo!: string;
  @IsBoolean() confirmacao!: boolean;
}

export class ConfirmarPagamentosDto {
  @IsOptional() @IsBoolean() confirmarComPagamentos?: boolean;
}
