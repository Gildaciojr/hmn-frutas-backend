import { Type } from 'class-transformer';
import { IsDefined, IsObject, ValidateNested } from 'class-validator';
import { CreateCompraDto } from '../compras/dto/create-compra.dto';
import { CreateVendaDto } from '../vendas/dto/create-venda.dto';

export class CreateCompraVendaDto {
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => CreateCompraDto)
  compra!: CreateCompraDto;

  // compraOrigemId é definido pelo servidor com a compra criada na mesma transação.
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => CreateVendaDto)
  venda!: CreateVendaDto;
}
