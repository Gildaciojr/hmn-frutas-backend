import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { StatusPagamento, StatusVenda } from '@prisma/client';
import {
  VISOES_OPERACAO,
  type VisaoOperacao,
} from '../../common/utils/arquivo-operacao';

export class SearchVendaDto {
  @IsOptional()
  @IsString()
  cliente?: string;

  @IsOptional()
  @IsUUID()
  clienteId?: string;

  @IsOptional()
  @IsString()
  placa?: string;

  @IsOptional()
  @IsString()
  numeroPedido?: string;

  @IsOptional()
  @IsString()
  numeroRomaneio?: string;

  @IsOptional()
  @IsEnum(StatusVenda)
  status?: StatusVenda;

  /** Visão da lista operacional: ativas (padrão), canceladas, arquivadas ou todas. */
  @IsOptional()
  @IsIn(VISOES_OPERACAO)
  visao?: VisaoOperacao;

  /** Financeiro: mantém na lista as vendas canceladas que ainda têm saldo a receber (cancelamento com "manter saldo"). */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  incluirSaldoEmAberto?: boolean;

  @IsOptional()
  @IsEnum(StatusPagamento)
  statusPagamento?: StatusPagamento;

  @IsOptional()
  @IsDateString({ strict: true })
  dataInicio?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  dataFim?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
