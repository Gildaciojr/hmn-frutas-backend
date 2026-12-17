import { IsBoolean, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { VersaoEsperadaDto } from '../../common/dto/versao-esperada.dto';
import { PartialType } from '@nestjs/mapped-types';

import { CreateVendaDto } from './create-venda.dto';

export class UpdateVendaDto extends PartialType(CreateVendaDto) {
  @IsOptional() @IsString() @MaxLength(2000) motivoAlteracao?: string;
  /** Confirmação explícita de correção de valor numa venda que já recebeu pagamentos. */
  @IsOptional() @IsBoolean() confirmarComPagamentos?: boolean;
  /** Confirmação explícita de troca de titular (cliente/fornecedor) quando já existem pagamentos. */
  @IsOptional() @IsBoolean() confirmarTitularidade?: boolean;
  @IsOptional() @ValidateNested() @Type(() => VersaoEsperadaDto)
  versaoEsperada?: VersaoEsperadaDto;
}
