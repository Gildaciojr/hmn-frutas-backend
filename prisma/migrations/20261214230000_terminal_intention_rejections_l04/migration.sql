BEGIN;
ALTER TABLE "IntencaoOperacional" ADD COLUMN rejeitada BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "IntencaoOperacional" DROP CONSTRAINT "IntencaoOperacional_kind_resource_check";
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_kind_resource_check" CHECK(
 (NOT rejeitada AND (
 (tipo='COMPRA_CRIAR' AND "compraId" IS NOT NULL AND "vendaId" IS NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo='VENDA_CRIAR' AND "vendaId" IS NOT NULL AND "compraId" IS NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo IN ('PERDA_CRIAR','PERDA_REVERTER') AND "perdaId" IS NOT NULL AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL))) OR
 (rejeitada AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL AND "perdaId" IS NULL AND "httpStatus" IN (400,409)));
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_rejection_snapshot_check" CHECK(NOT rejeitada OR resposta IS NULL OR COALESCE(
 jsonb_typeof(resposta)='object' AND resposta->'intencao'->>'classificacao'='REJEICAO_DEFINITIVA' AND
 resposta->'intencao'->'novaIntencaoPermitida'='true'::jsonb AND resposta->'intencao'->>'chave'=chave AND
 resposta->'intencao'->>'tipo'=tipo::text AND resposta->'intencao'->>'fingerprint'=fingerprint AND
 resposta->'intencao'->>'versaoFingerprint'='1' AND (resposta->>'statusCode')::integer="httpStatus" AND
 (("httpStatus"=400 AND resposta->>'code'='ESTOQUE_INSUFICIENTE') OR ("httpStatus"=409 AND resposta->>'code'='NUMERO_DOCUMENTAL_DUPLICADO')),false));
CREATE OR REPLACE FUNCTION hmn_validate_intention_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.rejeitada THEN RETURN NEW; END IF;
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
CREATE FUNCTION hmn_protect_terminal_rejection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.rejeitada AND NEW.resposta IS NULL THEN RAISE EXCEPTION 'New rejection requires snapshot' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN
  IF OLD.rejeitada THEN RAISE EXCEPTION 'Terminal rejection cannot be deleted' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF NEW.rejeitada IS DISTINCT FROM OLD.rejeitada THEN RAISE EXCEPTION 'Intention outcome is immutable' USING ERRCODE='23514'; END IF;
 IF OLD.rejeitada AND (to_jsonb(NEW)-'resposta' IS DISTINCT FROM to_jsonb(OLD)-'resposta' OR (NEW.resposta IS DISTINCT FROM OLD.resposta AND NEW.resposta IS NOT NULL)) THEN
  RAISE EXCEPTION 'Terminal rejection is immutable; only snapshot tombstoning allowed' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hmn_intention_terminal BEFORE INSERT OR UPDATE OR DELETE ON "IntencaoOperacional" FOR EACH ROW EXECUTE FUNCTION hmn_protect_terminal_rejection();
COMMIT;
