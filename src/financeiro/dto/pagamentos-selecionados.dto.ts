import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { FormaPagamento, TipoTransacao } from '@prisma/client';

export class ItemPagamentoSelecionadoDto {
  @IsUUID() transacaoId!: string;
  @IsInt() @Min(0) revisao!: number;
  @IsDateString() updatedAt!: string;
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999999.99)
  valor!: number;
}

/** Cada título recebe somente o valor informado para ele; nunca há rateio de um valor global. */
export class RegistrarPagamentosSelecionadosDto {
  @IsEnum(TipoTransacao) tipo!: TipoTransacao;
  @IsUUID() contraparteId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ItemPagamentoSelecionadoDto)
  itens!: ItemPagamentoSelecionadoDto[];
  @IsEnum(FormaPagamento) formaPagamento!: FormaPagamento;
  @IsDateString()
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/, {
    message: 'pagoEm deve conter data, hora e timezone',
  })
  pagoEm!: string;
  @IsOptional() @IsString() @MaxLength(1500) observacoes?: string;
  @Equals(true) confirmacao!: boolean;
}

export const situacoesTitulo = [
  'ABERTOS',
  'PENDENTES',
  'PARCIAIS',
  'VENCIDOS',
  'QUITADOS',
  'TODOS',
] as const;
export type SituacaoTitulo = (typeof situacoesTitulo)[number];

const dataCivil = /^\d{4}-\d{2}-\d{2}$/;

export class ConsultarTitulosDto {
  @IsEnum(TipoTransacao) tipo!: TipoTransacao;
  @IsOptional() @IsUUID() contraparteId?: string;
  @IsOptional() @IsString() @MaxLength(120) busca?: string;
  @IsOptional() @IsIn(situacoesTitulo) situacao?: SituacaoTitulo;
  @IsOptional() @Matches(dataCivil) inicio?: string;
  @IsOptional() @Matches(dataCivil) fim?: string;
  @IsOptional() @IsIn(['RECENTES', 'ANTIGAS']) ordem?: 'RECENTES' | 'ANTIGAS';
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  pagina?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  porPagina?: number;
}

export class ConsultarContrapartesDto {
  @IsEnum(TipoTransacao) tipo!: TipoTransacao;
  @IsOptional() @IsString() @MaxLength(120) busca?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  pagina?: number;
}
