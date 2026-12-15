import { IsEnum, IsOptional, IsString, MinLength, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { StatusVenda } from '@prisma/client';
import { VersionedOperationDto } from '../../common/dto/versao-esperada.dto';
export class UpdateVendaStatusDto extends VersionedOperationDto {
  @IsOptional() @IsString() @MaxLength(2000) motivoAlteracao?: string;
  @IsEnum(StatusVenda) status!: StatusVenda;
}
export class CancelarVendaDto extends VersionedOperationDto {
  @Transform(({value}:{value:unknown}):unknown=>typeof value==='string'?value.trim():value) @IsString() @MinLength(1) @MaxLength(2000) motivo!: string;
}
