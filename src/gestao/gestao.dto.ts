import { BadRequestException } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { DecisaoCancelamentoDto } from '../common/dto/decisao-gestao.dto';
export enum TipoCadastro {
  CLIENTE = 'CLIENTE',
  FORNECEDOR = 'FORNECEDOR',
  FAZENDA = 'FAZENDA',
}
export enum SituacaoCadastro {
  ATIVOS = 'ATIVOS',
  INATIVOS = 'INATIVOS',
  TODOS = 'TODOS',
}
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
export class SituacaoCadastroDto {
  @IsBoolean() ativo!: boolean;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) motivo!: string;
  @Equals(true) confirmacao!: boolean;
  @IsDateString() updatedAtEsperado!: string;
}
export class ExcluirCadastroDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) motivo!: string;
  @Equals(true) confirmacao!: boolean;
  @IsDateString() updatedAtEsperado!: string;
}
export class CancelarCompraDto extends DecisaoCancelamentoDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) motivo!: string;
  @Equals(true) confirmacao!: boolean;
}
export class ConsultarAuditoriaDto {
  @IsOptional() @IsString() @MaxLength(40) entidade?: string;
  @IsOptional() @IsUUID() registroId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
}
export function cadastroWhere(situacao?: string): { ativo?: boolean } {
  if (
    situacao &&
    !Object.values(SituacaoCadastro).some((value) => value === situacao)
  )
    throw new BadRequestException('Situação cadastral inválida');
  return situacao === SituacaoCadastro.TODOS
    ? {}
    : { ativo: situacao !== SituacaoCadastro.INATIVOS };
}
