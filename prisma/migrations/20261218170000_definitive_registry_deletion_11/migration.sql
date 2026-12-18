-- Migration 29 (06IJ.11): exclusão definitiva de cliente ou fornecedor que nunca teve vínculo.
-- Incremental: nenhuma tabela, coluna, constraint, índice, sequence ou linha existente é alterada.
-- Mudam somente a função usada pelos gatilhos "Cliente_06i_no_delete" e "Fornecedor_06i_no_delete"
-- e a ação aceita na conferência de CADASTRO_SITUACAO. A fazenda e os registros comerciais,
-- financeiros e de auditoria seguem com a proibição total de DELETE (hmn_06i_append_only).
BEGIN;

-- Fonte única da regra, usada pelo gatilho e pela tela: primeiro vínculo impeditivo, ou NULL.
-- Considera registros em qualquer situação: cancelados, inativos, revertidos, baixados e quitados.
CREATE FUNCTION hmn_11_registry_dependency(entidade_cadastro TEXT, cadastro_id TEXT) RETURNS TEXT
LANGUAGE plpgsql STABLE AS $$
DECLARE coluna TEXT;
BEGIN
 IF entidade_cadastro='Cliente' THEN
  coluna:='clienteId';
  IF EXISTS(SELECT 1 FROM "Venda" WHERE "clienteId"=cadastro_id) THEN RETURN 'VENDA'; END IF;
  IF EXISTS(SELECT 1 FROM "Compra" WHERE "clienteId"=cadastro_id) THEN RETURN 'COMPRA'; END IF;
  IF EXISTS(SELECT 1 FROM "Transacao" WHERE "clienteId"=cadastro_id) THEN RETURN 'TITULO'; END IF;
  IF EXISTS(SELECT 1 FROM "PagamentoTransacao" WHERE "clienteId"=cadastro_id) THEN RETURN 'PAGAMENTO'; END IF;
  IF EXISTS(SELECT 1 FROM "AlertaSistema" WHERE "clienteId"=cadastro_id) THEN RETURN 'ALERTA'; END IF;
 ELSIF entidade_cadastro='Fornecedor' THEN
  coluna:='fornecedorId';
  IF EXISTS(SELECT 1 FROM "Compra" WHERE "fornecedorId"=cadastro_id) THEN RETURN 'COMPRA'; END IF;
  IF EXISTS(SELECT 1 FROM "Transacao" WHERE "fornecedorId"=cadastro_id) THEN RETURN 'TITULO'; END IF;
  IF EXISTS(SELECT 1 FROM "PagamentoTransacao" WHERE "fornecedorId"=cadastro_id) THEN RETURN 'PAGAMENTO'; END IF;
  IF EXISTS(SELECT 1 FROM "AlertaFornecedor" WHERE "fornecedorId"=cadastro_id)
   OR EXISTS(SELECT 1 FROM "AlertaSistema" WHERE "fornecedorId"=cadastro_id) THEN RETURN 'ALERTA'; END IF;
 ELSE
  RETURN 'ENTIDADE';
 END IF;
 IF EXISTS(SELECT 1 FROM "AcordoFinanceiro" WHERE "contraparteId"=cadastro_id) THEN RETURN 'ACORDO'; END IF;
 -- Operação que já pertenceu ao cadastro e depois trocou de cliente ou fornecedor também é histórico.
 IF EXISTS(SELECT 1 FROM "AuditoriaOperacional" a WHERE a.entidade IN ('Compra','Venda','Transacao','PagamentoTransacao')
   AND (a.antes->>coluna=cadastro_id OR a.depois->>coluna=cadastro_id)) THEN RETURN 'AUDITORIA'; END IF;
 IF entidade_cadastro='Fornecedor' AND EXISTS(SELECT 1 FROM "FazendaFornecedor" WHERE "fornecedorId"=cadastro_id) THEN RETURN 'FAZENDA'; END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION hmn_11_registry_delete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor TEXT:=nullif(current_setting('hmn.actor_id',true),''); reason TEXT:=nullif(btrim(current_setting('hmn.motivo',true)),'');
 operator_name TEXT; vinculo TEXT;
BEGIN
 -- Sem operador identificado (DELETE direto no banco) a proibição original continua valendo.
 SELECT btrim(nome||' '||sobrenome) INTO operator_name FROM "User" WHERE id=actor AND role='ADMIN';
 IF operator_name IS NULL THEN
  RAISE EXCEPTION 'Exclusão definitiva permitida somente ao proprietário' USING ERRCODE='23514'; END IF;
 IF reason IS NULL THEN RAISE EXCEPTION 'Motivo obrigatório' USING ERRCODE='23514'; END IF;
 vinculo:=hmn_11_registry_dependency(TG_TABLE_NAME,OLD.id);
 IF vinculo IS NOT NULL THEN
  RAISE EXCEPTION 'Cadastro com histórico (%): exclusão definitiva proibida',vinculo USING ERRCODE='23514'; END IF;
 -- A auditoria não referencia o cadastro por chave estrangeira: permanece depois da exclusão.
 INSERT INTO "AuditoriaOperacional"("atorId","operadorNome",entidade,"entidadeId",acao,motivo,antes,depois,chave)
 VALUES(actor,operator_name,TG_TABLE_NAME,OLD.id,'EXCLUIR',reason,to_jsonb(OLD),'{"excluido":true}'::jsonb,nullif(current_setting('hmn.intention_key',true),''));
 RETURN OLD;
END $$;

-- Substituição atômica: os gatilhos mantêm nome e momento, e em nenhum instante ficam ausentes.
CREATE OR REPLACE TRIGGER "Cliente_06i_no_delete" BEFORE DELETE ON "Cliente" FOR EACH ROW EXECUTE FUNCTION hmn_11_registry_delete();
CREATE OR REPLACE TRIGGER "Fornecedor_06i_no_delete" BEFORE DELETE ON "Fornecedor" FOR EACH ROW EXECUTE FUNCTION hmn_11_registry_delete();

-- Mesma função da migration 28; única diferença: 'EXCLUIR' entre as ações de CADASTRO_SITUACAO.
CREATE OR REPLACE FUNCTION hmn_validate_intention_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.tipo::text IN ('CADASTRO_SITUACAO','COMPRA_CANCELAR','VENDA_CANCELAR','COMPRA_BAIXAR_SALDO','VENDA_BAIXAR_SALDO') THEN
  IF NEW.rejeitada THEN RETURN NEW; END IF;
  IF NOT EXISTS(SELECT 1 FROM "AuditoriaOperacional" a WHERE a."atorId"=NEW."atorId" AND a.chave=NEW.chave AND NEW.contexto=a.entidade||':'||a."entidadeId" AND
    ((NEW.tipo='CADASTRO_SITUACAO' AND a.acao IN ('INATIVAR','REATIVAR','EXCLUIR')) OR (NEW.tipo IN ('COMPRA_CANCELAR','VENDA_CANCELAR') AND a.acao='CANCELAR') OR (NEW.tipo::text IN ('COMPRA_BAIXAR_SALDO','VENDA_BAIXAR_SALDO') AND a.acao='BAIXAR_SALDO'))) THEN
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
