import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  Max,
} from 'class-validator';

import {
  ModeloCaminhao,
  StatusPagamento,
  TipoFreteVenda,
  ResponsabilidadeFrete,
  ModalidadeVenda,
} from '@prisma/client';
import { ConfirmacaoComercial } from '../../common/utils/commercial-confirmation';

export class CreateVendaDto {
  @IsOptional()
  @IsEnum(ConfirmacaoComercial)
  confirmacaoComercial?: ConfirmacaoComercial;

  //////////////////////////////////////////////////
  // CLIENTE
  //////////////////////////////////////////////////

  @IsOptional()
  @IsString()
  clienteId?: string;

  //////////////////////////////////////////////////
  // COMPRA DE ORIGEM
  //////////////////////////////////////////////////

  @IsOptional()
  @IsString()
  compraOrigemId?: string;

  //////////////////////////////////////////////////
  // IDENTIFICAÇÃO
  //////////////////////////////////////////////////

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  numeroPedido?: string;

  @IsOptional()
  @IsString()
  dataVenda?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  produto?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  qualidade?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  cidade?: string;

  @IsOptional()
  @IsString()
  @MaxLength(25)
  telefone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  localEntrega?: string;

  //////////////////////////////////////////////////
  // ROMANEIO
  //////////////////////////////////////////////////

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  numeroRomaneio?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  destino?: string;

  @IsOptional()
  @IsEnum(TipoFreteVenda)
  tipoFrete?: TipoFreteVenda;

  /** Quem assume o frete. Ausente na criação = SEM_FRETE; ausente na edição preserva o persistido. */
  @IsOptional()
  @IsEnum(ResponsabilidadeFrete)
  responsabilidadeFrete?: ResponsabilidadeFrete;

  /** Custo efetivo do transportador (só para EMPRESA_COBRA_DO_CLIENTE). */
  @IsOptional()
  @IsNumber()
  @Min(0)
  custoFreteTransportador?: number;

  /** Modalidade comercial; ausente = VENDA_COLOCADA na criação e preserva o persistido na edição. */
  @IsOptional()
  @IsEnum(ModalidadeVenda)
  modalidadeVenda?: ModalidadeVenda;

  //////////////////////////////////////////////////
  // CAMINHÃO
  //////////////////////////////////////////////////

  @IsOptional()
  @IsString()
  @MaxLength(20)
  @Matches(/^[A-Z]{3}-?[0-9][A-Z0-9][0-9]{2}$/i, {
    message: 'Placa inválida',
  })
  placa?: string;

  @IsOptional()
  @IsEnum(ModeloCaminhao)
  modeloCaminhao?: ModeloCaminhao;

  //////////////////////////////////////////////////
  // MOTORISTA
  //////////////////////////////////////////////////

  @IsOptional()
  @IsString()
  @MaxLength(150)
  motoristaNome?: string;

  @IsOptional()
  @IsString()
  @MaxLength(25)
  motoristaTelefone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(25)
  motoristaCpf?: string;

  //////////////////////////////////////////////////
  // PESAGEM
  //////////////////////////////////////////////////

  // ==============================================
  // ESTOQUE REAL
  // ==============================================

  @IsNumber()
  @Min(0.01)
  pesoBruto!: number;

  // ==============================================
  // DESCONTO OPERACIONAL
  // ==============================================

  @IsOptional()
  @IsNumber()
  @Min(0)
  pesoDesconto?: number;

  // ==============================================
  // FECHAMENTO FINANCEIRO
  // ==============================================

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  pesoLiquido?: number;

  // ==============================================
  // COMPATIBILIDADE
  // ==============================================

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  quantidadeKg?: number;

  // ==============================================
  // FRUTAS
  // ==============================================

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  quantidadeFrutas?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  mediaFruta?: number;

  //////////////////////////////////////////////////
  // FINANCEIRO
  //////////////////////////////////////////////////

  // ==============================================
  // PREÇO MELANCIA
  // ==============================================

  @IsNumber()
  @Min(0.01)
  precoMelancia!: number;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  observacaoPreco?: string;

  // ==============================================
  // COMPATIBILIDADE LEGADA
  // ==============================================

  @IsOptional()
  @IsNumber()
  @Min(0)
  precoMercado?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  precoFrete?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  valorPorKg?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  precoFinal?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  descontoFruta?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  descontoValor?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  icmsOutros?: number;

  // ==============================================
  // FECHAMENTO
  // ==============================================

  @IsOptional()
  @IsNumber()
  @Min(0)
  valorMelancia?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  freteTotal?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  descontoFinanceiro?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  valorTotal?: number;

  //////////////////////////////////////////////////
  // PAGAMENTO
  //////////////////////////////////////////////////

  @IsOptional()
  @IsEnum(StatusPagamento)
  statusPagamento?: StatusPagamento;

  //////////////////////////////////////////////////
  // VENCIMENTO
  //////////////////////////////////////////////////

  @IsOptional()
  @IsString()
  vencimento?: string;

  //////////////////////////////////////////////////
  // OBSERVAÇÕES
  //////////////////////////////////////////////////

  @IsOptional()
  @IsString()
  @MaxLength(3000)
  observacoes?: string;
}
