import { IsIn, IsOptional } from 'class-validator';

export const escopos = ['PAGAMENTO', 'OPERACAO'] as const;
export type EscopoComprovante = (typeof escopos)[number];

/** Só escolhas de apresentação: valores, datas e nomes vêm exclusivamente do banco. */
export class EmitirComprovanteDto {
  @IsOptional() @IsIn(escopos) escopo?: EscopoComprovante;
  @IsOptional() @IsIn(['sim', 'nao']) observacoes?: 'sim' | 'nao';
}
