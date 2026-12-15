import { Transform, Type } from 'class-transformer';
import { IsDateString, IsEnum, IsInt, IsNumber, IsObject, IsOptional, IsPositive, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { EstadoPerda, MotivoPerda } from '@prisma/client';

const trim = ({ value }: { value: unknown }): unknown => typeof value === 'string' ? value.trim() : value;
export class CreatePerdaDto {
  @IsOptional() @Transform(trim) @IsUUID() compraOrigemId?: string | null;
  @IsNumber({ allowNaN: false, allowInfinity: false }) @IsPositive() pesoBruto!: number;
  @IsEnum(MotivoPerda) motivo!: MotivoPerda;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) justificativa!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) dataOperacional!: string;
}
export class PerdaVersionDto {
  @IsInt() @Min(0) @Max(2147483647) operacaoRevisao!: number;
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) @IsDateString() operacaoUpdatedAt!: string;
}
export class ReverterPerdaDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) justificativa!: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => PerdaVersionDto) versaoEsperada?: PerdaVersionDto;
}
export class SearchPerdaDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) dataInicio?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) dataFim?: string;
  @IsOptional() @Transform(trim) @IsUUID() compraOrigemId?: string;
  @IsOptional() @IsEnum(MotivoPerda) motivo?: MotivoPerda;
  @IsOptional() @IsEnum(EstadoPerda) estado?: EstadoPerda;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(21474836) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
