import { Type } from 'class-transformer';
import { ArrayMinSize, ArrayUnique, IsArray, IsDateString, IsInt, IsOptional, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator';
const utcMilliseconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export class VersaoTituloDto {
  @IsUUID() id!: string;
  @Matches(utcMilliseconds) @IsDateString() updatedAt!: string;
  @IsInt() @Min(0) @Max(2147483647) revisao!: number;
}
export class VersaoEsperadaDto {
  @Matches(utcMilliseconds) @IsDateString() operacaoUpdatedAt!: string;
  @IsInt() @Min(0) @Max(2147483647) operacaoRevisao!: number;
  @IsArray() @ArrayMinSize(1) @ArrayUnique((item: unknown) => item !== null && typeof item === 'object' ? Reflect.get(item, 'id') : item)
  @ValidateNested({ each: true }) @Type(() => VersaoTituloDto)
  titulos!: VersaoTituloDto[];
}
export class VersionedOperationDto {
  @IsOptional() @ValidateNested() @Type(() => VersaoEsperadaDto)
  versaoEsperada?: VersaoEsperadaDto;
}
