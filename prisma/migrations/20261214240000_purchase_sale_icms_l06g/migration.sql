-- Lote 06-G. Somente acréscimos: nenhum valor histórico é reescrito.
-- PostgreSQL exige commit antes de usar um rótulo de enum novo.
BEGIN;
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'COMPRA_VENDA_CRIAR';
COMMIT;
BEGIN;
-- Marca registros cujo total já desconta ICMS/outros. Os antigos ficam com a fórmula original.
ALTER TABLE "Compra" ADD COLUMN "icmsNoCalculo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Venda" ADD COLUMN "icmsNoCalculo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "IntencaoOperacional" DROP CONSTRAINT "IntencaoOperacional_kind_resource_check";
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_kind_resource_check" CHECK(
 (NOT rejeitada AND (
 (tipo='COMPRA_CRIAR' AND "compraId" IS NOT NULL AND "vendaId" IS NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo='VENDA_CRIAR' AND "vendaId" IS NOT NULL AND "compraId" IS NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo='COMPRA_VENDA_CRIAR' AND "compraId" IS NOT NULL AND "vendaId" IS NOT NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo IN ('PERDA_CRIAR','PERDA_REVERTER') AND "perdaId" IS NOT NULL AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL))) OR
 (rejeitada AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL AND "perdaId" IS NULL AND "httpStatus" IN (400,409)));
CREATE OR REPLACE FUNCTION hmn_validate_intention_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.rejeitada THEN RETURN NEW; END IF;
 IF NEW.tipo IN ('PERDA_CRIAR','PERDA_REVERTER') THEN
  IF NOT EXISTS(SELECT 1 FROM "PerdaEstoque" p WHERE p.id=NEW."perdaId" AND
   ((NEW.tipo='PERDA_CRIAR' AND p."usuarioResponsavelId"=NEW."atorId") OR
    (NEW.tipo='PERDA_REVERTER' AND p.estado='REVERTIDA' AND p."revertidaPorId"=NEW."atorId"))) THEN
   RAISE EXCEPTION 'Intention must reference its own loss event and actor' USING ERRCODE='23514';
  END IF;
 ELSIF NEW.tipo='COMPRA_VENDA_CRIAR' THEN
  IF NOT EXISTS(SELECT 1 FROM "Transacao" t JOIN "Venda" v ON v.id=NEW."vendaId" AND v."compraOrigemId"=NEW."compraId"
    WHERE t.id=NEW."transacaoId" AND t."compraId"=NEW."compraId" AND t.tipo='SAIDA') THEN
   RAISE EXCEPTION 'Intention must reference its own purchase, linked sale and title' USING ERRCODE='23514';
  END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM "Transacao" t WHERE t.id=NEW."transacaoId" AND ((NEW.tipo='COMPRA_CRIAR' AND t."compraId"=NEW."compraId" AND t.tipo='SAIDA') OR (NEW.tipo='VENDA_CRIAR' AND t."vendaId"=NEW."vendaId" AND t.tipo='ENTRADA'))) THEN
  RAISE EXCEPTION 'Intention must reference its own operation and title' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
COMMIT;
