-- Lote 06-H: acordo consolidado sem alterar valores históricos.
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'ACORDO_CRIAR';
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'ACORDO_PAGAR';
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'ACORDO_REVERTER';
BEGIN;
-- CreateEnum
CREATE TYPE "EstadoAcordoFinanceiro" AS ENUM ('ATIVO', 'REVERTIDO');

-- AlterTable
ALTER TABLE "Transacao" ADD COLUMN     "acordoOrigemId" TEXT,
ADD COLUMN     "substituidaPorAcordoId" TEXT;

-- AlterTable
ALTER TABLE "IntencaoOperacional" ADD COLUMN     "acordoId" TEXT,
ADD COLUMN     "pagamentoAcordoId" TEXT;

-- CreateTable
CREATE TABLE "AcordoFinanceiro" (
    "id" TEXT NOT NULL,
    "tipo" "TipoTransacao" NOT NULL,
    "contraparteId" TEXT NOT NULL,
    "saldoOriginal" DECIMAL(18,2) NOT NULL,
    "valorOriginal" DECIMAL(18,2) NOT NULL,
    "pagamentosAnteriores" DECIMAL(18,2) NOT NULL,
    "desconto" DECIMAL(12,2) NOT NULL,
    "acrescimo" DECIMAL(12,2) NOT NULL,
    "valorAcordado" DECIMAL(12,2) NOT NULL,
    "motivo" VARCHAR(2000) NOT NULL,
    "estado" "EstadoAcordoFinanceiro" NOT NULL DEFAULT 'ATIVO',
    "atorId" TEXT NOT NULL,
    "operadorNome" TEXT NOT NULL,
    "revisao" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "revertidoEm" TIMESTAMP(3),
    "revertidoPorId" TEXT,
    "motivoReversao" VARCHAR(2000),

    CONSTRAINT "AcordoFinanceiro_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AcordoTitulo" (
    "acordoId" TEXT NOT NULL,
    "transacaoId" TEXT NOT NULL,
    "valorOriginal" DECIMAL(12,2) NOT NULL,
    "pagoAnterior" DECIMAL(12,2) NOT NULL,
    "saldoAnterior" DECIMAL(12,2) NOT NULL,
    "revisaoOriginal" INTEGER NOT NULL,

    CONSTRAINT "AcordoTitulo_pkey" PRIMARY KEY ("acordoId","transacaoId")
);

-- CreateIndex
CREATE INDEX "AcordoFinanceiro_tipo_contraparteId_estado_idx" ON "AcordoFinanceiro"("tipo", "contraparteId", "estado");

-- CreateIndex
CREATE INDEX "AcordoTitulo_transacaoId_idx" ON "AcordoTitulo"("transacaoId");

-- CreateIndex
CREATE UNIQUE INDEX "Transacao_acordoOrigemId_key" ON "Transacao"("acordoOrigemId");

-- CreateIndex
CREATE INDEX "Transacao_substituidaPorAcordoId_idx" ON "Transacao"("substituidaPorAcordoId");

-- CreateIndex
CREATE UNIQUE INDEX "IntencaoOperacional_pagamentoAcordoId_key" ON "IntencaoOperacional"("pagamentoAcordoId");

-- AddForeignKey
ALTER TABLE "Transacao" ADD CONSTRAINT "Transacao_acordoOrigemId_fkey" FOREIGN KEY ("acordoOrigemId") REFERENCES "AcordoFinanceiro"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transacao" ADD CONSTRAINT "Transacao_substituidaPorAcordoId_fkey" FOREIGN KEY ("substituidaPorAcordoId") REFERENCES "AcordoFinanceiro"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_acordoId_fkey" FOREIGN KEY ("acordoId") REFERENCES "AcordoFinanceiro"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_pagamentoAcordoId_fkey" FOREIGN KEY ("pagamentoAcordoId") REFERENCES "PagamentoTransacao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcordoFinanceiro" ADD CONSTRAINT "AcordoFinanceiro_atorId_fkey" FOREIGN KEY ("atorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcordoFinanceiro" ADD CONSTRAINT "AcordoFinanceiro_revertidoPorId_fkey" FOREIGN KEY ("revertidoPorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcordoTitulo" ADD CONSTRAINT "AcordoTitulo_acordoId_fkey" FOREIGN KEY ("acordoId") REFERENCES "AcordoFinanceiro"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcordoTitulo" ADD CONSTRAINT "AcordoTitulo_transacaoId_fkey" FOREIGN KEY ("transacaoId") REFERENCES "Transacao"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "AcordoFinanceiro" ADD CONSTRAINT "AcordoFinanceiro_math_check" CHECK(
 "valorOriginal">=0 AND "pagamentosAnteriores">=0 AND "saldoOriginal">0 AND
 "saldoOriginal"="valorOriginal"-"pagamentosAnteriores" AND "desconto">=0 AND "acrescimo">=0 AND
 NOT("desconto">0 AND "acrescimo">0) AND ("desconto">0 OR "acrescimo">0) AND
 "valorAcordado">=0 AND "valorAcordado"="saldoOriginal"-"desconto"+"acrescimo" AND
 length(btrim(motivo))>0 AND (estado='ATIVO' OR ("revertidoEm" IS NOT NULL AND "revertidoPorId" IS NOT NULL AND length(btrim("motivoReversao"))>0)));
ALTER TABLE "AcordoTitulo" ADD CONSTRAINT "AcordoTitulo_math_check" CHECK("valorOriginal">=0 AND "pagoAnterior">=0 AND "saldoAnterior">0 AND "saldoAnterior"="valorOriginal"-"pagoAnterior");
ALTER TABLE "Transacao" ADD CONSTRAINT "Transacao_agreement_roles_check" CHECK(NOT ("acordoOrigemId" IS NOT NULL AND "substituidaPorAcordoId" IS NOT NULL));
ALTER TABLE "IntencaoOperacional" DROP CONSTRAINT "IntencaoOperacional_kind_resource_check";
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_kind_resource_check" CHECK(
 ("acordoId" IS NULL AND "pagamentoAcordoId" IS NULL AND (
 (NOT rejeitada AND (
 (tipo='COMPRA_CRIAR' AND "compraId" IS NOT NULL AND "vendaId" IS NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo='VENDA_CRIAR' AND "vendaId" IS NOT NULL AND "compraId" IS NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo='COMPRA_VENDA_CRIAR' AND "compraId" IS NOT NULL AND "vendaId" IS NOT NULL AND "transacaoId" IS NOT NULL AND "perdaId" IS NULL) OR
 (tipo IN ('PERDA_CRIAR','PERDA_REVERTER') AND "perdaId" IS NOT NULL AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL))) OR
 (rejeitada AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL AND "perdaId" IS NULL AND "httpStatus" IN (400,409)))) OR
 (NOT rejeitada AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL AND "perdaId" IS NULL AND "acordoId" IS NOT NULL AND
 ((tipo IN ('ACORDO_CRIAR','ACORDO_REVERTER') AND "pagamentoAcordoId" IS NULL) OR (tipo='ACORDO_PAGAR' AND "pagamentoAcordoId" IS NOT NULL))));
-- Recusa definitiva de um comando de acordo também precisa ser gravável no ledger.
ALTER TABLE "IntencaoOperacional" DROP CONSTRAINT "IntencaoOperacional_rejection_snapshot_check";
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_rejection_snapshot_check" CHECK(NOT rejeitada OR resposta IS NULL OR COALESCE(
 jsonb_typeof(resposta)='object' AND resposta->'intencao'->>'classificacao'='REJEICAO_DEFINITIVA' AND
 resposta->'intencao'->'novaIntencaoPermitida'='true'::jsonb AND resposta->'intencao'->>'chave'=chave AND
 resposta->'intencao'->>'tipo'=tipo::text AND resposta->'intencao'->>'fingerprint'=fingerprint AND
 resposta->'intencao'->>'versaoFingerprint'='1' AND (resposta->>'statusCode')::integer="httpStatus" AND
 (("httpStatus"=400 AND resposta->>'code'='ESTOQUE_INSUFICIENTE') OR ("httpStatus"=409 AND resposta->>'code'='NUMERO_DOCUMENTAL_DUPLICADO') OR
  ("httpStatus" IN (400,409) AND resposta->>'code'='ACORDO_REJEITADO' AND tipo IN ('ACORDO_CRIAR','ACORDO_PAGAR','ACORDO_REVERTER'))),false));
CREATE UNIQUE INDEX "IntencaoOperacional_agreement_terminal_key" ON "IntencaoOperacional"("acordoId",tipo) WHERE tipo IN ('ACORDO_CRIAR','ACORDO_REVERTER');
CREATE OR REPLACE FUNCTION hmn_validate_intention_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.rejeitada THEN RETURN NEW; END IF;
 IF NEW.tipo IN ('ACORDO_CRIAR','ACORDO_PAGAR','ACORDO_REVERTER') THEN
  IF NOT EXISTS(SELECT 1 FROM "AcordoFinanceiro" a WHERE a.id=NEW."acordoId" AND
   ((NEW.tipo='ACORDO_CRIAR' AND a."atorId"=NEW."atorId") OR
    (NEW.tipo='ACORDO_REVERTER' AND a.estado='REVERTIDO' AND a."revertidoPorId"=NEW."atorId") OR
    (NEW.tipo='ACORDO_PAGAR' AND EXISTS(SELECT 1 FROM "PagamentoTransacao" p JOIN "Transacao" t ON t.id=p."transacaoId" WHERE p.id=NEW."pagamentoAcordoId" AND t."acordoOrigemId"=a.id)))) THEN
   RAISE EXCEPTION 'Agreement intention resource mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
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

CREATE FUNCTION hmn_guard_agreement_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Agreement history cannot be deleted' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='AcordoTitulo' THEN RAISE EXCEPTION 'Agreement snapshots are immutable' USING ERRCODE='23514'; END IF;
 IF (NEW.tipo,NEW."contraparteId",NEW."saldoOriginal",NEW."valorOriginal",NEW."pagamentosAnteriores",NEW.desconto,NEW.acrescimo,NEW."valorAcordado",NEW.motivo,NEW."atorId",NEW."operadorNome",NEW."createdAt") IS DISTINCT FROM
 (OLD.tipo,OLD."contraparteId",OLD."saldoOriginal",OLD."valorOriginal",OLD."pagamentosAnteriores",OLD.desconto,OLD.acrescimo,OLD."valorAcordado",OLD.motivo,OLD."atorId",OLD."operadorNome",OLD."createdAt") THEN
  RAISE EXCEPTION 'Agreement composition is immutable' USING ERRCODE='23514';
 END IF;
 IF OLD.estado='REVERTIDO' THEN RAISE EXCEPTION 'Reversed agreement is terminal' USING ERRCODE='23514'; END IF;
 IF NEW.estado='REVERTIDO' AND EXISTS(SELECT 1 FROM "PagamentoTransacao" p JOIN "Transacao" t ON t.id=p."transacaoId" WHERE t."acordoOrigemId"=OLD.id) THEN
  RAISE EXCEPTION 'Reversal cannot erase real agreement payments' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "AcordoFinanceiro_immutable" BEFORE UPDATE OR DELETE ON "AcordoFinanceiro" FOR EACH ROW EXECUTE FUNCTION hmn_guard_agreement_history();
CREATE TRIGGER "AcordoTitulo_immutable" BEFORE UPDATE OR DELETE ON "AcordoTitulo" FOR EACH ROW EXECUTE FUNCTION hmn_guard_agreement_history();
CREATE FUNCTION hmn_guard_negotiated_title() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD."substituidaPorAcordoId" IS NOT NULL AND
 (NEW.valor,NEW."valorPago",NEW."valorRestante",NEW."statusFinanceiro",NEW."clienteId",NEW."fornecedorId",NEW.tipo,NEW."compraId",NEW."vendaId") IS DISTINCT FROM
 (OLD.valor,OLD."valorPago",OLD."valorRestante",OLD."statusFinanceiro",OLD."clienteId",OLD."fornecedorId",OLD.tipo,OLD."compraId",OLD."vendaId") THEN
  RAISE EXCEPTION 'Negotiated original title is financially immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Transacao_negotiated_immutable" BEFORE UPDATE ON "Transacao" FOR EACH ROW EXECUTE FUNCTION hmn_guard_negotiated_title();
CREATE FUNCTION hmn_guard_negotiated_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "Transacao" t WHERE t.id=NEW."transacaoId" AND t."substituidaPorAcordoId" IS NOT NULL) THEN
  RAISE EXCEPTION 'Payment belongs to the consolidated agreement' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "PagamentoTransacao_agreement_guard" BEFORE INSERT OR UPDATE ON "PagamentoTransacao" FOR EACH ROW EXECUTE FUNCTION hmn_guard_negotiated_payment();
CREATE FUNCTION hmn_validate_agreement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE aid text; a "AcordoFinanceiro"%ROWTYPE; n integer; v numeric; p numeric; s numeric;
BEGIN
 IF TG_TABLE_NAME='AcordoFinanceiro' THEN aid=NEW.id;
 ELSIF TG_TABLE_NAME='AcordoTitulo' THEN aid=NEW."acordoId";
 ELSE
  aid=COALESCE(NEW."acordoOrigemId",NEW."substituidaPorAcordoId",OLD."substituidaPorAcordoId");
 END IF;
 IF aid IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO a FROM "AcordoFinanceiro" WHERE id=aid;
 SELECT count(*),sum("valorOriginal"),sum("pagoAnterior"),sum("saldoAnterior") INTO n,v,p,s FROM "AcordoTitulo" WHERE "acordoId"=aid;
 IF n<1 OR n>100 OR v<>a."valorOriginal" OR p<>a."pagamentosAnteriores" OR s<>a."saldoOriginal" THEN
  RAISE EXCEPTION 'Agreement snapshot totals mismatch' USING ERRCODE='23514';
 END IF;
 -- Obrigação zerada por desconto integral: extinta por ajuste, sem título e sem pagamento.
 IF a."valorAcordado"=0 THEN
  IF EXISTS(SELECT 1 FROM "Transacao" WHERE "acordoOrigemId"=aid) THEN
   RAISE EXCEPTION 'Extinguished agreement cannot own a title' USING ERRCODE='23514';
  END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM "Transacao" t WHERE t."acordoOrigemId"=aid AND t.valor=a."valorAcordado" AND t.tipo=a.tipo AND
 ((a.tipo='ENTRADA' AND t."clienteId"=a."contraparteId" AND t."fornecedorId" IS NULL) OR (a.tipo='SAIDA' AND t."fornecedorId"=a."contraparteId" AND t."clienteId" IS NULL)) AND
 ((a.estado='ATIVO' AND t."statusFinanceiro"<>'CANCELADO') OR (a.estado='REVERTIDO' AND t."statusFinanceiro"='CANCELADO'))) THEN
  RAISE EXCEPTION 'Agreement financial title mismatch' USING ERRCODE='23514';
 END IF;
 IF a.estado='ATIVO' AND EXISTS(SELECT 1 FROM "AcordoTitulo" l JOIN "Transacao" t ON t.id=l."transacaoId" WHERE l."acordoId"=aid AND
 (t."substituidaPorAcordoId" IS DISTINCT FROM aid OR t.tipo<>a.tipo OR (CASE WHEN a.tipo='ENTRADA' THEN t."clienteId" ELSE t."fornecedorId" END) IS DISTINCT FROM a."contraparteId" OR
 t.valor<>l."valorOriginal" OR COALESCE(t."valorPago",0)<>l."pagoAnterior" OR COALESCE(t."valorRestante",0)<>l."saldoAnterior")) THEN
  RAISE EXCEPTION 'Agreement original title mismatch' USING ERRCODE='23514';
 END IF;
 IF a.estado='REVERTIDO' AND EXISTS(SELECT 1 FROM "Transacao" WHERE "substituidaPorAcordoId"=aid) THEN RAISE EXCEPTION 'Reversed agreement still locks original titles' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER "AcordoFinanceiro_consistency" AFTER INSERT OR UPDATE ON "AcordoFinanceiro" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hmn_validate_agreement();
CREATE CONSTRAINT TRIGGER "AcordoTitulo_consistency" AFTER INSERT ON "AcordoTitulo" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hmn_validate_agreement();
CREATE CONSTRAINT TRIGGER "Transacao_agreement_consistency" AFTER INSERT OR UPDATE ON "Transacao" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hmn_validate_agreement();
COMMIT;
