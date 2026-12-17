-- Migration 28 (aditiva, 06IJ.9): autonomia operacional e integridade financeira.
-- Nada é apagado nem reescrito: apenas colunas novas com DEFAULT, novos rótulos de enum e substituição de funções/constraints para reconhecer os novos comandos.
-- 1) Rótulos de enum (ficam fora da transação; o novo rótulo só é referenciado por texto abaixo).
ALTER TYPE "StatusFinanceiro" ADD VALUE IF NOT EXISTS 'BAIXADO';
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'COMPRA_BAIXAR_SALDO';
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'VENDA_BAIXAR_SALDO';
BEGIN;
-- 2) Efeito físico do cancelamento, independente do status comercial.
ALTER TABLE "Venda" ADD COLUMN "cancelamentoSemRetorno" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Compra" ADD COLUMN "cancelamentoMantemEstoque" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Venda" ADD CONSTRAINT "Venda_sem_retorno_somente_cancelada_check" CHECK (NOT "cancelamentoSemRetorno" OR status='CANCELADA');
ALTER TABLE "Compra" ADD CONSTRAINT "Compra_mantem_estoque_somente_cancelada_check" CHECK (NOT "cancelamentoMantemEstoque" OR status='CANCELADA');
-- 3) Baixa de saldo sem caixa, excedente do caixa realizado e valor comercial original do título.
ALTER TABLE "Transacao" ADD COLUMN "valorBaixado" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Transacao" ADD COLUMN "baixadoEm" TIMESTAMP(3);
ALTER TABLE "Transacao" ADD COLUMN "baixaMotivo" TEXT;
ALTER TABLE "Transacao" ADD COLUMN "valorExcedente" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Transacao" ADD COLUMN "valorOriginal" DECIMAL(12,2);
ALTER TABLE "Transacao" ADD CONSTRAINT "Transacao_baixa_check" CHECK ("valorBaixado" >= 0 AND "valorExcedente" >= 0 AND ("valorBaixado" = 0 OR "baixadoEm" IS NOT NULL));
ALTER TABLE "Transacao" ADD CONSTRAINT "Transacao_baixa_sem_excedente_check" CHECK ("valorBaixado" = 0 OR "valorExcedente" = 0);
-- 4) Auditoria passa a registrar os novos campos e a ação BAIXAR_SALDO (motivo obrigatório).
CREATE OR REPLACE FUNCTION hmn_06i_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor TEXT:=nullif(current_setting('hmn.actor_id',true),''); reason TEXT:=nullif(btrim(current_setting('hmn.motivo',true)),'');
 before_row JSONB; after_row JSONB; action TEXT; operator_name TEXT;
BEGIN
 IF actor IS NULL THEN RETURN NEW; END IF;
 SELECT btrim(nome||' '||sobrenome) INTO STRICT operator_name FROM "User" WHERE id=actor;
 SELECT jsonb_object_agg(key,value) INTO after_row FROM jsonb_each(to_jsonb(NEW)) WHERE key=ANY(string_to_array(TG_ARGV[0],','));
 IF TG_OP='UPDATE' THEN
  SELECT jsonb_object_agg(key,value) INTO before_row FROM jsonb_each(to_jsonb(OLD)) WHERE key=ANY(string_to_array(TG_ARGV[0],','));
  IF before_row=after_row THEN RETURN NEW; END IF;
 END IF;
 action:=CASE WHEN TG_OP='INSERT' THEN CASE WHEN TG_TABLE_NAME='PagamentoTransacao' THEN 'PAGAMENTO' ELSE 'CRIAR' END
 WHEN after_row->>'ativo'='false' AND before_row->>'ativo'='true' THEN 'INATIVAR'
 WHEN after_row->>'ativo'='true' AND before_row->>'ativo'='false' THEN 'REATIVAR'
 WHEN after_row->>'status'='CANCELADA' AND before_row->>'status'<>'CANCELADA' THEN 'CANCELAR'
 WHEN after_row->>'statusFinanceiro'='BAIXADO' AND before_row->>'statusFinanceiro' IS DISTINCT FROM 'BAIXADO' THEN 'BAIXAR_SALDO'
 WHEN after_row->>'estado'='REVERTIDO' OR after_row->>'estado'='REVERTIDA' THEN 'REVERTER' ELSE 'EDITAR' END;
 IF action IN ('CANCELAR','INATIVAR','REATIVAR','REVERTER','BAIXAR_SALDO') AND reason IS NULL THEN RAISE EXCEPTION 'Motivo obrigatório' USING ERRCODE='23514'; END IF;
 INSERT INTO "AuditoriaOperacional"("atorId","operadorNome",entidade,"entidadeId",acao,motivo,antes,depois,chave)
 VALUES(actor,operator_name,TG_TABLE_NAME,NEW.id,action,reason,before_row,after_row,nullif(current_setting('hmn.intention_key',true),''));
 RETURN NEW;
END $$;
DROP TRIGGER "Venda_06i_audit" ON "Venda";
CREATE TRIGGER "Venda_06i_audit" AFTER INSERT OR UPDATE ON "Venda" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('clienteId,compraOrigemId,dataVenda,numeroPedido,numeroRomaneio,pesoBruto,pesoDesconto,pesoLiquido,quantidadeFrutas,precoMelancia,valorMelancia,valorTotal,freteTotal,icmsOutros,status,statusPagamento,motivoCancelamento,canceladoEm,observacoes,placa,cancelamentoSemRetorno,modalidadeVenda');
DROP TRIGGER "Compra_06i_audit" ON "Compra";
CREATE TRIGGER "Compra_06i_audit" AFTER INSERT OR UPDATE ON "Compra" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('fornecedorId,fazendaFornecedorId,clienteId,dataCompra,numeroFolha,kgBruto,kgLiquido,quantidadeFrutas,tipoDesconto,descontoPercentualAplicado,descontoKgManual,precoKg,despesas,icmsOutros,valorTotal,status,motivoCancelamento,canceladoEm,observacoes,placa,motoristaNome,motoristaTelefone,cancelamentoMantemEstoque');
DROP TRIGGER "Transacao_06i_audit" ON "Transacao";
CREATE TRIGGER "Transacao_06i_audit" AFTER INSERT OR UPDATE ON "Transacao" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('tipo,clienteId,fornecedorId,compraId,vendaId,valor,valorPago,valorRestante,statusFinanceiro,vencimento,acordoOrigemId,substituidaPorAcordoId,descricao,observacoes,valorBaixado,baixadoEm,baixaMotivo,valorExcedente,valorOriginal');
-- 5) Intenções idempotentes dos novos comandos de baixa.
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
 ((tipo IN ('ACORDO_CRIAR','ACORDO_REVERTER') AND "pagamentoAcordoId" IS NULL) OR (tipo='ACORDO_PAGAR' AND "pagamentoAcordoId" IS NOT NULL)))
 OR (tipo::text IN ('CADASTRO_SITUACAO','COMPRA_CANCELAR','VENDA_CANCELAR','COMPRA_BAIXAR_SALDO','VENDA_BAIXAR_SALDO') AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL AND "perdaId" IS NULL AND "acordoId" IS NULL AND "pagamentoAcordoId" IS NULL));
ALTER TABLE "IntencaoOperacional" DROP CONSTRAINT "IntencaoOperacional_rejection_snapshot_check";
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_rejection_snapshot_check" CHECK(NOT rejeitada OR resposta IS NULL OR COALESCE(
 jsonb_typeof(resposta)='object' AND resposta->'intencao'->>'classificacao'='REJEICAO_DEFINITIVA' AND
 resposta->'intencao'->'novaIntencaoPermitida'='true'::jsonb AND resposta->'intencao'->>'chave'=chave AND
 resposta->'intencao'->>'tipo'=tipo::text AND resposta->'intencao'->>'fingerprint'=fingerprint AND
 resposta->'intencao'->>'versaoFingerprint'='1' AND (resposta->>'statusCode')::integer="httpStatus" AND
 (("httpStatus"=400 AND resposta->>'code'='ESTOQUE_INSUFICIENTE') OR
 ("httpStatus"=409 AND resposta->>'code'='NUMERO_DOCUMENTAL_DUPLICADO') OR
 ("httpStatus" IN (400,409) AND resposta->>'code'='ACORDO_REJEITADO' AND tipo IN ('ACORDO_CRIAR','ACORDO_PAGAR','ACORDO_REVERTER')) OR
 ("httpStatus" IN (400,409) AND resposta->>'code'='GESTAO_REJEITADA' AND tipo::text IN ('CADASTRO_SITUACAO','COMPRA_CANCELAR','VENDA_CANCELAR','COMPRA_BAIXAR_SALDO','VENDA_BAIXAR_SALDO'))),false));
CREATE OR REPLACE FUNCTION hmn_validate_intention_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.tipo::text IN ('CADASTRO_SITUACAO','COMPRA_CANCELAR','VENDA_CANCELAR','COMPRA_BAIXAR_SALDO','VENDA_BAIXAR_SALDO') THEN
  IF NEW.rejeitada THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaOperacional" a WHERE a."atorId"=NEW."atorId" AND a.chave=NEW.chave AND NEW.contexto=a.entidade||':'||a."entidadeId" AND
    ((NEW.tipo='CADASTRO_SITUACAO' AND a.acao IN ('INATIVAR','REATIVAR')) OR (NEW.tipo IN ('COMPRA_CANCELAR','VENDA_CANCELAR') AND a.acao='CANCELAR') OR (NEW.tipo::text IN ('COMPRA_BAIXAR_SALDO','VENDA_BAIXAR_SALDO') AND a.acao='BAIXAR_SALDO'))) THEN
    RAISE EXCEPTION 'Management intention audit mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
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
COMMIT;
