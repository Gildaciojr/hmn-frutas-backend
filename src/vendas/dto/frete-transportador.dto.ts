import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { FormaPagamento } from '@prisma/client';

export class PagarFreteTransportadorDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  valor!: number;

  @IsEnum(FormaPagamento)
  formaPagamento!: FormaPagamento;

  @IsDateString({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  pagoEm!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacoes?: string;
}

export class EstornarFreteTransportadorDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  motivo!: string;
}
