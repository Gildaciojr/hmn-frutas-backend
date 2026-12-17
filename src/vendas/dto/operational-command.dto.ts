import { IsEnum, IsOptional, IsString, MinLength, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { StatusVenda } from '@prisma/client';
import { VersionedOperationDto } from '../../common/dto/versao-esperada.dto';
import { DecisaoCancelamentoDto } from '../../common/dto/decisao-gestao.dto';
export class UpdateVendaStatusDto extends VersionedOperationDto {
  @IsOptional() @IsString() @MaxLength(2000) motivoAlteracao?: string;
  @IsEnum(StatusVenda) status!: StatusVenda;
}
export class CancelarVendaDto extends DecisaoCancelamentoDto {
  @Transform(({value}:{value:unknown}):unknown=>typeof value==='string'?value.trim():value) @IsString() @MinLength(1) @MaxLength(2000) motivo!: string;
}
