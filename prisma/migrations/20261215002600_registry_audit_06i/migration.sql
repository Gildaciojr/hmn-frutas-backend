-- Single additive migration 26: operational audit and reversible registry state.
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'CADASTRO_SITUACAO';
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'COMPRA_CANCELAR';
ALTER TYPE "TipoIntencaoOperacional" ADD VALUE IF NOT EXISTS 'VENDA_CANCELAR';
BEGIN;
ALTER TABLE "Cliente" ADD COLUMN ativo BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Fornecedor" ADD COLUMN ativo BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "FazendaFornecedor" ADD COLUMN ativo BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE "AuditoriaOperacional" (
 id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,"atorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
 "operadorNome" TEXT NOT NULL,entidade VARCHAR(40) NOT NULL,"entidadeId" TEXT NOT NULL,acao VARCHAR(30) NOT NULL,
 motivo VARCHAR(2000),antes JSONB,depois JSONB NOT NULL,resultado VARCHAR(20) NOT NULL DEFAULT 'CONFIRMADA' CHECK(resultado='CONFIRMADA'),
 chave VARCHAR(36),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "AuditoriaOperacional_entidade_entidadeId_createdAt_idx" ON "AuditoriaOperacional"(entidade,"entidadeId","createdAt");
CREATE INDEX "AuditoriaOperacional_atorId_createdAt_idx" ON "AuditoriaOperacional"("atorId","createdAt");
CREATE FUNCTION hmn_06i_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'Histórico imutável: exclusão física ou alteração da auditoria proibida' USING ERRCODE='23514'; END $$;
CREATE TRIGGER "AuditoriaOperacional_immutable" BEFORE UPDATE OR DELETE ON "AuditoriaOperacional" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE FUNCTION hmn_06i_audit() RETURNS trigger LANGUAGE plpgsql AS $$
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
 WHEN after_row->>'estado'='REVERTIDO' OR after_row->>'estado'='REVERTIDA' THEN 'REVERTER' ELSE 'EDITAR' END;
 IF action IN ('CANCELAR','INATIVAR','REATIVAR','REVERTER') AND reason IS NULL THEN RAISE EXCEPTION 'Motivo obrigatório' USING ERRCODE='23514'; END IF;
 INSERT INTO "AuditoriaOperacional"("atorId","operadorNome",entidade,"entidadeId",acao,motivo,antes,depois,chave)
 VALUES(actor,operator_name,TG_TABLE_NAME,NEW.id,action,reason,before_row,after_row,nullif(current_setting('hmn.intention_key',true),''));
 RETURN NEW;
END $$;
CREATE TRIGGER "Cliente_06i_audit" AFTER INSERT OR UPDATE ON "Cliente" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('tipoCliente,nome,telefone,email,cpf,cnpj,razaoSocial,inscricaoEstadual,nomeFantasia,proprietarioNome,endereco,bairro,cep,cidade,estado,observacoes,descontoPercentual,ativo');
CREATE TRIGGER "Cliente_06i_no_delete" BEFORE DELETE ON "Cliente" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "Fornecedor_06i_audit" AFTER INSERT OR UPDATE ON "Fornecedor" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('nome,sobrenome,telefone,estado,observacoes,limiteFinanceiroValor,limiteFinanceiroDias,ativo');
CREATE TRIGGER "Fornecedor_06i_no_delete" BEFORE DELETE ON "Fornecedor" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "FazendaFornecedor_06i_audit" AFTER INSERT OR UPDATE ON "FazendaFornecedor" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('fornecedorId,nome,cidade,estado,observacoes,ativo');
CREATE TRIGGER "FazendaFornecedor_06i_no_delete" BEFORE DELETE ON "FazendaFornecedor" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "Compra_06i_audit" AFTER INSERT OR UPDATE ON "Compra" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('fornecedorId,fazendaFornecedorId,clienteId,dataCompra,numeroFolha,kgBruto,kgLiquido,quantidadeFrutas,tipoDesconto,descontoPercentualAplicado,descontoKgManual,precoKg,despesas,icmsOutros,valorTotal,status,motivoCancelamento,canceladoEm,observacoes,placa,motoristaNome,motoristaTelefone');
CREATE TRIGGER "Compra_06i_no_delete" BEFORE DELETE ON "Compra" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "Venda_06i_audit" AFTER INSERT OR UPDATE ON "Venda" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('clienteId,compraOrigemId,dataVenda,numeroPedido,numeroRomaneio,pesoBruto,pesoDesconto,pesoLiquido,quantidadeFrutas,precoMelancia,valorMelancia,valorTotal,freteTotal,icmsOutros,status,statusPagamento,motivoCancelamento,canceladoEm,observacoes,placa');
CREATE TRIGGER "Venda_06i_no_delete" BEFORE DELETE ON "Venda" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "Transacao_06i_audit" AFTER INSERT OR UPDATE ON "Transacao" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('tipo,clienteId,fornecedorId,compraId,vendaId,valor,valorPago,valorRestante,statusFinanceiro,vencimento,acordoOrigemId,substituidaPorAcordoId,descricao,observacoes');
CREATE TRIGGER "Transacao_06i_no_delete" BEFORE DELETE ON "Transacao" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "PagamentoTransacao_06i_audit" AFTER INSERT OR UPDATE ON "PagamentoTransacao" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('transacaoId,valor,valorRestanteApos,formaPagamento,pagoEm,observacoes');
CREATE TRIGGER "PagamentoTransacao_06i_no_delete" BEFORE DELETE ON "PagamentoTransacao" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "DespesaOperacional_06i_audit" AFTER INSERT OR UPDATE ON "DespesaOperacional" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('data,atividade,valor,transacaoId,observacoes');
CREATE TRIGGER "DespesaOperacional_06i_no_delete" BEFORE DELETE ON "DespesaOperacional" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "PerdaEstoque_06i_audit" AFTER INSERT OR UPDATE ON "PerdaEstoque" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('compraOrigemId,pesoBruto,motivo,justificativa,dataOperacional,estado,motivoReversao,revertidaPorId,revertidaEm');
CREATE TRIGGER "PerdaEstoque_06i_no_delete" BEFORE DELETE ON "PerdaEstoque" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();
CREATE TRIGGER "AcordoFinanceiro_06i_audit" AFTER INSERT OR UPDATE ON "AcordoFinanceiro" FOR EACH ROW EXECUTE FUNCTION hmn_06i_audit('tipo,contraparteId,saldoOriginal,valorOriginal,pagamentosAnteriores,desconto,acrescimo,valorAcordado,motivo,estado,revertidoPorId,revertidoEm,motivoReversao');
CREATE TRIGGER "AcordoFinanceiro_06i_no_delete" BEFORE DELETE ON "AcordoFinanceiro" FOR EACH ROW EXECUTE FUNCTION hmn_06i_append_only();

CREATE FUNCTION hmn_06i_available() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_id TEXT; current_id TEXT; enabled BOOLEAN;
BEGIN
 IF TG_TABLE_NAME='Compra' THEN
  IF TG_OP='INSERT' OR NEW."fornecedorId" IS DISTINCT FROM OLD."fornecedorId" OR NEW."fazendaFornecedorId" IS DISTINCT FROM OLD."fazendaFornecedorId" THEN
   SELECT ativo INTO enabled FROM "Fornecedor" WHERE id=NEW."fornecedorId" FOR SHARE;
   IF enabled IS NOT TRUE THEN RAISE EXCEPTION 'Fornecedor inativo ou inexistente' USING ERRCODE='23514'; END IF;
   SELECT ativo INTO enabled FROM "FazendaFornecedor" WHERE id=NEW."fazendaFornecedorId" AND "fornecedorId"=NEW."fornecedorId" FOR SHARE;
   IF enabled IS NOT TRUE THEN RAISE EXCEPTION 'Fazenda inativa ou incompatível' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='Venda' THEN
  IF NEW."clienteId" IS NOT NULL THEN
  IF TG_OP='INSERT' OR NEW."clienteId" IS DISTINCT FROM OLD."clienteId" THEN
   SELECT ativo INTO enabled FROM "Cliente" WHERE id=NEW."clienteId" FOR SHARE;
   IF enabled IS NOT TRUE THEN RAISE EXCEPTION 'Cliente inativo ou inexistente' USING ERRCODE='23514'; END IF;
  END IF;
  END IF;
 ELSIF TG_TABLE_NAME='FazendaFornecedor' AND TG_OP='INSERT' THEN
  SELECT ativo INTO enabled FROM "Fornecedor" WHERE id=NEW."fornecedorId" FOR SHARE;
  IF enabled IS NOT TRUE THEN RAISE EXCEPTION 'Fornecedor inativo ou inexistente' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Compra_06i_available" BEFORE INSERT OR UPDATE ON "Compra" FOR EACH ROW EXECUTE FUNCTION hmn_06i_available();
CREATE TRIGGER "Venda_06i_available" BEFORE INSERT OR UPDATE ON "Venda" FOR EACH ROW EXECUTE FUNCTION hmn_06i_available();
CREATE TRIGGER "FazendaFornecedor_06i_available" BEFORE INSERT ON "FazendaFornecedor" FOR EACH ROW EXECUTE FUNCTION hmn_06i_available();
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
 OR (tipo::text IN ('CADASTRO_SITUACAO','COMPRA_CANCELAR','VENDA_CANCELAR') AND "compraId" IS NULL AND "vendaId" IS NULL AND "transacaoId" IS NULL AND "perdaId" IS NULL AND "acordoId" IS NULL AND "pagamentoAcordoId" IS NULL));
ALTER TABLE "IntencaoOperacional" DROP CONSTRAINT "IntencaoOperacional_rejection_snapshot_check";
ALTER TABLE "IntencaoOperacional" ADD CONSTRAINT "IntencaoOperacional_rejection_snapshot_check" CHECK(NOT rejeitada OR resposta IS NULL OR COALESCE(
 jsonb_typeof(resposta)='object' AND resposta->'intencao'->>'classificacao'='REJEICAO_DEFINITIVA' AND
 resposta->'intencao'->'novaIntencaoPermitida'='true'::jsonb AND resposta->'intencao'->>'chave'=chave AND
 resposta->'intencao'->>'tipo'=tipo::text AND resposta->'intencao'->>'fingerprint'=fingerprint AND
 resposta->'intencao'->>'versaoFingerprint'='1' AND (resposta->>'statusCode')::integer="httpStatus" AND
 (("httpStatus"=400 AND resposta->>'code'='ESTOQUE_INSUFICIENTE') OR
 ("httpStatus"=409 AND resposta->>'code'='NUMERO_DOCUMENTAL_DUPLICADO') OR
 ("httpStatus" IN (400,409) AND resposta->>'code'='ACORDO_REJEITADO' AND tipo IN ('ACORDO_CRIAR','ACORDO_PAGAR','ACORDO_REVERTER')) OR
 ("httpStatus" IN (400,409) AND resposta->>'code'='GESTAO_REJEITADA' AND tipo::text IN ('CADASTRO_SITUACAO','COMPRA_CANCELAR','VENDA_CANCELAR'))),false));
CREATE OR REPLACE FUNCTION hmn_validate_intention_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.tipo::text IN ('CADASTRO_SITUACAO','COMPRA_CANCELAR','VENDA_CANCELAR') THEN
  IF NEW.rejeitada THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaOperacional" a WHERE a."atorId"=NEW."atorId" AND a.chave=NEW.chave AND NEW.contexto=a.entidade||':'||a."entidadeId" AND
    ((NEW.tipo='CADASTRO_SITUACAO' AND a.acao IN ('INATIVAR','REATIVAR')) OR (NEW.tipo IN ('COMPRA_CANCELAR','VENDA_CANCELAR') AND a.acao='CANCELAR'))) THEN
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
