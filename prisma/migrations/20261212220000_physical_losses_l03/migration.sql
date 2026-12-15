-- PostgreSQL16 requires a commit before new enum labels are used.
BEGIN;
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'PERDA_CRIAR';
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'PERDA_REVERTER';
COMMIT;
BEGIN;
CREATE TYPE "MotivoPerda" AS ENUM ('PERDA_DEFINITIVA','AVARIA_COM_DESCARTE','DETERIORACAO');
CREATE TYPE "EstadoPerda" AS ENUM ('EFETIVA','REVERTIDA');
CREATE TABLE "PerdaEstoque" (
 id TEXT PRIMARY KEY, "compraOrigemId" TEXT REFERENCES "Compra"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "pesoBruto" DOUBLE PRECISION NOT NULL CHECK("pesoBruto">0 AND "pesoBruto"<'Infinity'::double precision),
 motivo "MotivoPerda" NOT NULL, justificativa VARCHAR(2000) NOT NULL CHECK(length(btrim(justificativa))>0),
 "dataOperacional" TIMESTAMP(3) NOT NULL,
 "usuarioResponsavelId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 estado "EstadoPerda" NOT NULL DEFAULT 'EFETIVA', revisao INTEGER NOT NULL DEFAULT 0 CHECK(revisao>=0),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 "reversaoId" TEXT UNIQUE, "motivoReversao" VARCHAR(2000),
 "revertidaPorId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE, "revertidaEm" TIMESTAMP(3),
 CONSTRAINT "PerdaEstoque_reversal_check" CHECK(
  (estado='EFETIVA' AND "reversaoId" IS NULL AND "motivoReversao" IS NULL AND "revertidaPorId" IS NULL AND "revertidaEm" IS NULL) OR
  (estado='REVERTIDA' AND "reversaoId" IS NOT NULL AND "reversaoId" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND length(btrim("motivoReversao"))>0 AND "motivoReversao" IS NOT NULL AND "revertidaPorId" IS NOT NULL AND "revertidaEm" IS NOT NULL))
);
CREATE INDEX "PerdaEstoque_compraOrigemId_estado_idx" ON "PerdaEstoque"("compraOrigemId",estado);
CREATE INDEX "PerdaEstoque_dataOperacional_id_idx" ON "PerdaEstoque"("dataOperacional",id);
CREATE INDEX "PerdaEstoque_estado_dataOperacional_idx" ON "PerdaEstoque"(estado,"dataOperacional");
CREATE INDEX "PerdaEstoque_motivo_dataOperacional_idx" ON "PerdaEstoque"(motivo,"dataOperacional");
ALTER TABLE "IntencaoOperacional" ADD COLUMN "perdaId" TEXT REFERENCES "PerdaEstoque"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
-- Title remains mandatory for both original commercial variants below.
ALTER TABLE "IntencaoOperacional" ALTER COLUMN "transacaoId" DROP NOT NULL;
ALTER TABLE "IntencaoOperacional" DROP CONSTRAINT "IntencaoOperacional_kind_resource_check";
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_kind_resource_check" CHECK(
 (tipo='COMPRA_CRIAR' AND "compraId" IS NOT NULL AND "vendaId" IS NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo='VENDA_CRIAR' AND "vendaId" IS NOT NULL AND "compraId" IS NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo IN ('PERDA_CRIAR','PERDA_REVERTER') AND "perdaId" IS NOT NULL AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL));
CREATE UNIQUE INDEX "IntencaoOperacional_perdaId_tipo_key" ON "IntencaoOperacional"("perdaId",tipo);
CREATE OR REPLACE FUNCTION hmn_validate_intention_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.tipo IN ('PERDA_CRIAR','PERDA_REVERTER') THEN
  IF NOT EXISTS(SELECT 1 FROM "PerdaEstoque" p WHERE p.id=NEW."perdaId" AND
   ((NEW.tipo='PERDA_CRIAR' AND p."usuarioResponsavelId"=NEW."atorId") OR
    (NEW.tipo='PERDA_REVERTER' AND p.estado='REVERTIDA' AND p."revertidaPorId"=NEW."atorId"))) THEN
   RAISE EXCEPTION 'Intention must reference its own loss event and actor' USING ERRCODE='23514';
  END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM "Transacao" t WHERE t.id=NEW."transacaoId" AND ((NEW.tipo='COMPRA_CRIAR' AND t."compraId"=NEW."compraId" AND t.tipo='SAIDA') OR (NEW.tipo='VENDA_CRIAR' AND t."vendaId"=NEW."vendaId" AND t.tipo='ENTRADA'))) THEN
  RAISE EXCEPTION 'Intention must reference its own operation and title' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION hmn_protect_loss() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Loss deletion prohibited' USING ERRCODE='23514'; END IF;
 IF OLD.estado<>'EFETIVA' OR NEW.estado<>'REVERTIDA' OR
  ROW(NEW.id,NEW."compraOrigemId",NEW."pesoBruto",NEW.motivo,NEW.justificativa,NEW."dataOperacional",NEW."usuarioResponsavelId",NEW."createdAt")
  IS DISTINCT FROM ROW(OLD.id,OLD."compraOrigemId",OLD."pesoBruto",OLD.motivo,OLD.justificativa,OLD."dataOperacional",OLD."usuarioResponsavelId",OLD."createdAt") THEN
  RAISE EXCEPTION 'Confirmed loss is immutable; only one full audited reversal is allowed' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hmn_perda_immutable BEFORE UPDATE OR DELETE ON "PerdaEstoque" FOR EACH ROW EXECUTE FUNCTION hmn_protect_loss();
CREATE TRIGGER hmn_perda_revision BEFORE UPDATE ON "PerdaEstoque" FOR EACH ROW EXECUTE FUNCTION hmn_advance_operational_revision();
CREATE FUNCTION hmn_touch_loss_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."compraOrigemId" IS NOT NULL THEN UPDATE "Compra" SET "updatedAt"=date_trunc('milliseconds',clock_timestamp() AT TIME ZONE 'UTC') WHERE id=NEW."compraOrigemId"; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER hmn_perda_origin AFTER INSERT OR UPDATE ON "PerdaEstoque" FOR EACH ROW EXECUTE FUNCTION hmn_touch_loss_origin();
COMMIT;
