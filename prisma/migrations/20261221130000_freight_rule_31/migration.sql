-- 06IJ.14: identifica as vendas submetidas à regra de frete confirmada (Colocado / + Frete).
-- NULL = regra anterior, preservada. Sem preenchimento retroativo.
ALTER TABLE "Venda" ADD COLUMN "regraFrete" INTEGER;
