import { IsBoolean, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { VersaoEsperadaDto } from '../../common/dto/versao-esperada.dto';
import { PartialType } from '@nestjs/mapped-types';

import { CreateCompraDto } from './create-compra.dto';

export class UpdateCompraDto extends PartialType(CreateCompraDto) {
  @IsOptional() @IsString() @MaxLength(2000) motivoAlteracao?: string;
  /** Confirmação explícita de correção de valor numa compra que já recebeu pagamentos. */
  @IsOptional() @IsBoolean() confirmarComPagamentos?: boolean;
  /** Confirmação explícita de troca de titular (cliente/fornecedor) quando já existem pagamentos. */
  @IsOptional() @IsBoolean() confirmarTitularidade?: boolean;
  @IsOptional() @ValidateNested() @Type(() => VersaoEsperadaDto)
  versaoEsperada?: VersaoEsperadaDto;
}
