import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export enum DisponibilidadeNominal {
  POSITIVA = 'POSITIVA',
  ZERADA = 'ZERADA',
  NEGATIVA = 'NEGATIVA',
}
export enum DisponibilidadeEfetiva {
  DISPONIVEL = 'DISPONIVEL',
  INDISPONIVEL = 'INDISPONIVEL',
}
export enum OrdemCarga {
  ASC = 'ASC',
  DESC = 'DESC',
}
export class PageDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(21474836)
  page?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
export class SearchCargaDto extends PageDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(120)
  busca?: string;
  @IsOptional() @IsUUID() fornecedorId?: string;
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dataInicio?: string;
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dataFim?: string;
  @IsOptional()
  @IsEnum(DisponibilidadeNominal)
  disponibilidadeNominal?: DisponibilidadeNominal;
  @IsOptional()
  @IsEnum(DisponibilidadeEfetiva)
  disponibilidadeEfetiva?: DisponibilidadeEfetiva;
  @IsOptional() @IsEnum(OrdemCarga) ordem?: OrdemCarga;
}
export class DetailCargaDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(21474836)
  vendasPage?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  vendasPageSize?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(21474836)
  perdasPage?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  perdasPageSize?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(21474836)
  titulosPage?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  titulosPageSize?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(21474836)
  pagamentosPage?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pagamentosPageSize?: number;
}
