-- 06IJ.13 (migration 30): responsabilidade pelo frete da venda.
-- Aditiva e retrocompatível: colunas opcionais, sem recalcular nem alterar nenhuma venda existente.
CREATE TYPE "ResponsabilidadeFrete" AS ENUM ('SEM_FRETE', 'CLIENTE_PAGA_TRANSPORTADOR', 'EMPRESA_PAGA', 'EMPRESA_COBRA_DO_CLIENTE');

ALTER TABLE "Venda" ADD COLUMN "responsabilidadeFrete" "ResponsabilidadeFrete";
ALTER TABLE "Venda" ADD COLUMN "custoFreteTransportador" DECIMAL(12,2);
