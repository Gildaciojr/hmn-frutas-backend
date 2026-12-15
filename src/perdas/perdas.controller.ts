import { RejectedIntention } from '../common/utils/intention-rejection';
import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/auth.service';
import { IdempotentReplay } from '../common/utils/operational-intention';
import { CreatePerdaDto, ReverterPerdaDto, SearchPerdaDto } from './dto/perda.dto';
import { PerdasService } from './perdas.service';

@UseGuards(JwtAuthGuard)
@Controller('perdas')
export class PerdasController {
  constructor(private readonly service: PerdasService) {}
  private async command<T>(work: () => Promise<T>, response: Response) {
    try { return await work(); } catch (error: unknown) {
      if(error instanceof RejectedIntention && error.replayed) response.setHeader('Idempotency-Replayed','true');
      if (error instanceof IdempotentReplay) { response.setHeader('Idempotency-Replayed', 'true'); return error.snapshot; }
      throw error;
    }
  }
  @Post()
  create(@Body() body: CreatePerdaDto, @Req() req: Request & { user: JwtPayload }, @Res({ passthrough: true }) response: Response, @Headers('idempotency-key') key?: string) {
    return this.command(() => this.service.create(body, req.user.sub, { requireKey: true, key }), response);
  }
  @Get()
  findAll(@Query() query: SearchPerdaDto) { return this.service.findAll(query); }
  @Get(':id')
  findOne(@Param('id', new ParseUUIDPipe()) id: string) { return this.service.findOne(id); }
  @Post(':id/reverter')
  reverter(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: ReverterPerdaDto, @Req() req: Request & { user: JwtPayload }, @Res({ passthrough: true }) response: Response, @Headers('idempotency-key') key?: string) {
    return this.command(() => this.service.reverter(id, body, req.user.sub, { requireKey: true, key }), response);
  }
}
