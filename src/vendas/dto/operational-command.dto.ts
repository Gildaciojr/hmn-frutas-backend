import { Equals, IsEnum, IsOptional, IsString, MinLength, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { StatusVenda } from '@prisma/client';
import { VersionedOperationDto } from '../../common/dto/versao-esperada.dto';
import { DecisaoCancelamentoDto } from '../../common/dto/decisao-gestao.dto';
export class UpdateVendaStatusDto extends VersionedOperationDto {
  @IsOptional() @IsString() @MaxLength(2000) motivoAlteracao?: string;
  @IsEnum(StatusVenda) status!: StatusVenda;
}
export class CancelarVendaDto extends DecisaoCancelamentoDto {
  /** A tela publicada na 06IJ.7 envia a confirmação explícita; o backend a aceita (antes retornava 400 e a venda nunca era cancelada pela tela). */
  @IsOptional() @Equals(true) confirmacao?: boolean;
  @Transform(({value}:{value:unknown}):unknown=>typeof value==='string'?value.trim():value) @IsString() @MinLength(1) @MaxLength(2000) motivo!: string;
}
