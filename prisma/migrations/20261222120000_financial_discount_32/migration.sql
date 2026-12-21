-- 06IJ.15: desconto financeiro (comercial) de compras e vendas. Somente aditiva, sem backfill.
ALTER TABLE "Compra" ADD COLUMN "descontoFinanceiro" DECIMAL(12,2);
ALTER TABLE "Venda" ADD COLUMN "descontoFinanceiro" DECIMAL(12,2);
