-- Migration 27 (aditiva): modalidade comercial da venda.
-- Registros existentes assumem VENDA_COLOCADA (fórmula original: mercadoria - frete - adiantamento); nada é recalculado.
CREATE TYPE "ModalidadeVenda" AS ENUM ('VENDA_COLOCADA', 'VENDA_MAIS_FRETE');
ALTER TABLE "Venda" ADD COLUMN "modalidadeVenda" "ModalidadeVenda" NOT NULL DEFAULT 'VENDA_COLOCADA';
