-- 06IJ.13 (migration 30): responsabilidade pelo frete da venda.
-- Aditiva e retrocompatível: colunas opcionais, sem recalcular nem alterar nenhuma venda existente.
CREATE TYPE "ResponsabilidadeFrete" AS ENUM ('SEM_FRETE', 'CLIENTE_PAGA_TRANSPORTADOR', 'EMPRESA_PAGA', 'EMPRESA_COBRA_DO_CLIENTE');

ALTER TABLE "Venda" ADD COLUMN "responsabilidadeFrete" "ResponsabilidadeFrete";
ALTER TABLE "Venda" ADD COLUMN "custoFreteTransportador" DECIMAL(12,2);

-- Pagamento do transportador: despesa operacional vinculada à venda (opcional; despesas antigas ficam intactas).
CREATE TYPE "FinalidadeDespesa" AS ENUM ('FRETE_VENDA');

ALTER TABLE "DespesaOperacional" ADD COLUMN "vendaId" TEXT;
ALTER TABLE "DespesaOperacional" ADD COLUMN "finalidade" "FinalidadeDespesa";

ALTER TABLE "DespesaOperacional" ADD CONSTRAINT "DespesaOperacional_finalidade_exige_venda_check" CHECK ("finalidade" IS NULL OR "vendaId" IS NOT NULL);

CREATE INDEX "DespesaOperacional_vendaId_finalidade_idx" ON "DespesaOperacional"("vendaId", "finalidade");

ALTER TABLE "DespesaOperacional" ADD CONSTRAINT "DespesaOperacional_vendaId_fkey" FOREIGN KEY ("vendaId") REFERENCES "Venda"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
