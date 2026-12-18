import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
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
  MinLength,
} from 'class-validator';
import { TipoTransacao } from '@prisma/client';

export class SimularEstornoDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  pagamentoIds!: string[];
}

/** O estorno cancela somente os lançamentos informados; nunca redistribui valores para outras cargas. */
export class EstornarPagamentosDto extends SimularEstornoDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(5, { message: 'Informe o motivo do cancelamento.' })
  @MaxLength(500)
  motivo!: string;

  @Equals(true) confirmacao!: boolean;
}

export const situacoesHistorico = ['TODOS', 'ATIVOS', 'ESTORNADOS'] as const;

export class ConsultarHistoricoPagamentosDto {
  @IsOptional() @IsEnum(TipoTransacao) tipo?: TipoTransacao;
  @IsOptional() @IsUUID() contraparteId?: string;
  /** Carga: a compra e as vendas abastecidas por ela. */
  @IsOptional() @IsUUID() cargaId?: string;
  @IsOptional() @IsUUID() compraId?: string;
  @IsOptional() @IsUUID() vendaId?: string;
  @IsOptional() @IsUUID() transacaoId?: string;
  @IsOptional() @IsString() @MaxLength(80) busca?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) de?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) ate?: string;
  @IsOptional()
  @IsIn(situacoesHistorico)
  situacao?: (typeof situacoesHistorico)[number];
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pagina?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limite?: number;
}
