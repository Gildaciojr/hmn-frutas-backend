import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsDateString,
  IsEnum,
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
import { TipoTransacao } from '@prisma/client';
import { RegistrarPagamentoDto } from './registrar-pagamento.dto';
export class TituloAcordoDto {
  @IsUUID() id!: string;
  @IsInt() @Min(0) revisao!: number;
  @IsDateString() updatedAt!: string;
}
export class CriarAcordoDto {
  @IsEnum(TipoTransacao) tipo!: TipoTransacao;
  @IsUUID() contraparteId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => TituloAcordoDto)
  titulos!: TituloAcordoDto[];
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999.99)
  valorAcordado!: number;
  @IsString() @MaxLength(2000) motivo!: string;
  @Equals(true) confirmacao!: boolean;
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  vencimento?: string | null;
}
export class PagarAcordoDto extends RegistrarPagamentoDto {
  @IsInt() @Min(0) revisao!: number;
  @Equals(true) confirmacao!: boolean;
}
export class ReverterAcordoDto {
  @IsInt() @Min(0) revisao!: number;
  @IsString() @MaxLength(2000) motivo!: string;
  @Equals(true) confirmacao!: boolean;
}
