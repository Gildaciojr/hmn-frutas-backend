import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CargasService } from './cargas.service';
import { DetailCargaDto, SearchCargaDto } from './dto/cargas.dto';
@UseGuards(JwtAuthGuard)
@Controller('cargas')
export class CargasController {
  constructor(private readonly service: CargasService) {}
  @Get() findAll(@Query() query: SearchCargaDto) {
    return this.service.findAll(query);
  }
  @Get(':compraId') findOne(
    @Param('compraId', new ParseUUIDPipe()) id: string,
    @Query() query: DetailCargaDto,
  ) {
    return this.service.findOne(id, query);
  }
}
