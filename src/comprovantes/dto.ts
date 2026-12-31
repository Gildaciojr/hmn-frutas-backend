import { FormaPagamento } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const escopos = ['PAGAMENTO', 'OPERACAO'] as const;
export type EscopoComprovante = (typeof escopos)[number];

/** Só escolhas de apresentação: valores, datas e nomes vêm exclusivamente do banco. */
export class EmitirComprovanteDto {
  @IsOptional() @IsIn(escopos) escopo?: EscopoComprovante;
  @IsOptional() @IsIn(['sim', 'nao']) observacoes?: 'sim' | 'nao';
}

export const tiposCentral = [
  'TODOS',
  'PAGAMENTOS',
  'RECEBIMENTOS',
  'ESTORNOS',
] as const;

const DIA = /^\d{4}-\d{2}-\d{2}$/;

export class ConsultarCentralDto {
  @IsOptional() @IsIn(tiposCentral) tipo?: (typeof tiposCentral)[number];
  @IsOptional() @IsUUID() clienteId?: string;
  @IsOptional() @IsUUID() fornecedorId?: string;
  @IsOptional() @IsEnum(FormaPagamento) forma?: FormaPagamento;
  @IsOptional() @Matches(DIA) @IsDateString({ strict: true }) de?: string;
  @IsOptional() @Matches(DIA) @IsDateString({ strict: true }) ate?: string;
  @IsOptional() @IsString() @MaxLength(80) busca?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  pagina?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limite?: number;
}
