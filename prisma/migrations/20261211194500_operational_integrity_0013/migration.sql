BEGIN;
-- Additive only: no historical financial values are rewritten.
ALTER TABLE "Compra" ADD COLUMN "revisao" INTEGER NOT NULL DEFAULT 0 CHECK (revisao >= 0);
ALTER TABLE "Venda" ADD COLUMN "revisao" INTEGER NOT NULL DEFAULT 0 CHECK (revisao >= 0);
ALTER TABLE "Transacao" ADD COLUMN "revisao" INTEGER NOT NULL DEFAULT 0 CHECK (revisao >= 0);
CREATE TYPE "TipoIntencaoOperacional" AS ENUM ('COMPRA_CRIAR','VENDA_CRIAR');
CREATE TABLE "IntencaoOperacional" (
 "id" TEXT PRIMARY KEY, "atorId" TEXT NOT NULL,
 "tipo" "TipoIntencaoOperacional" NOT NULL, "contexto" VARCHAR(80) NOT NULL DEFAULT 'AVULSA',
 "chave" VARCHAR(36) NOT NULL, "fingerprint" CHAR(64) NOT NULL, "versaoFingerprint" INTEGER NOT NULL DEFAULT 1,
 "compraId" TEXT, "vendaId" TEXT, "transacaoId" TEXT NOT NULL,
 "resposta" JSONB, "httpStatus" INTEGER NOT NULL DEFAULT 201,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "respostaExpiraEm" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "IntencaoOperacional_atorId_fkey" FOREIGN KEY("atorId") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "IntencaoOperacional_compraId_fkey" FOREIGN KEY("compraId") REFERENCES "Compra"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "IntencaoOperacional_vendaId_fkey" FOREIGN KEY("vendaId") REFERENCES "Venda"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "IntencaoOperacional_transacaoId_fkey" FOREIGN KEY("transacaoId") REFERENCES "Transacao"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "IntencaoOperacional_fingerprint_check" CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 CONSTRAINT "IntencaoOperacional_key_check" CHECK(chave ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
 CONSTRAINT "IntencaoOperacional_kind_resource_check" CHECK((tipo='COMPRA_CRIAR' AND "compraId" IS NOT NULL AND "vendaId" IS NULL) OR (tipo='VENDA_CRIAR' AND "vendaId" IS NOT NULL AND "compraId" IS NULL))
);
CREATE UNIQUE INDEX "IntencaoOperacional_atorId_tipo_contexto_chave_key" ON "IntencaoOperacional"("atorId",tipo,contexto,chave);
CREATE UNIQUE INDEX "IntencaoOperacional_compraId_key" ON "IntencaoOperacional"("compraId");
CREATE UNIQUE INDEX "IntencaoOperacional_vendaId_key" ON "IntencaoOperacional"("vendaId");
CREATE UNIQUE INDEX "IntencaoOperacional_transacaoId_key" ON "IntencaoOperacional"("transacaoId");
CREATE INDEX "IntencaoOperacional_respostaExpiraEm_idx" ON "IntencaoOperacional"("respostaExpiraEm");
CREATE FUNCTION hmn_advance_operational_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.revisao := OLD.revisao + 1;
 NEW."updatedAt" := GREATEST(NEW."updatedAt",OLD."updatedAt"+interval '1 millisecond',date_trunc('milliseconds',clock_timestamp() AT TIME ZONE 'UTC'));
 RETURN NEW;
END $$;
CREATE TRIGGER hmn_compra_revision BEFORE UPDATE ON "Compra" FOR EACH ROW EXECUTE FUNCTION hmn_advance_operational_revision();
CREATE TRIGGER hmn_venda_revision BEFORE UPDATE ON "Venda" FOR EACH ROW EXECUTE FUNCTION hmn_advance_operational_revision();
CREATE TRIGGER hmn_transacao_revision BEFORE UPDATE ON "Transacao" FOR EACH ROW EXECUTE FUNCTION hmn_advance_operational_revision();
CREATE FUNCTION hmn_touch_title_roots() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_compra TEXT; new_compra TEXT; old_venda TEXT; new_venda TEXT; root_id TEXT;
BEGIN
 IF TG_OP <> 'INSERT' THEN old_compra:=OLD."compraId"; old_venda:=OLD."vendaId"; END IF;
 IF TG_OP <> 'DELETE' THEN new_compra:=NEW."compraId"; new_venda:=NEW."vendaId"; END IF;
 FOR root_id IN SELECT id FROM "Compra" WHERE id IN (old_compra,new_compra) ORDER BY id LOOP
  UPDATE "Compra" SET "updatedAt"=date_trunc('milliseconds',clock_timestamp() AT TIME ZONE 'UTC') WHERE id=root_id;
 END LOOP;
 FOR root_id IN SELECT id FROM "Venda" WHERE id IN (old_venda,new_venda) ORDER BY id LOOP
  UPDATE "Venda" SET "updatedAt"=date_trunc('milliseconds',clock_timestamp() AT TIME ZONE 'UTC') WHERE id=root_id;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER hmn_title_roots AFTER INSERT OR UPDATE OR DELETE ON "Transacao" FOR EACH ROW EXECUTE FUNCTION hmn_touch_title_roots();
CREATE FUNCTION hmn_touch_payment_title() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_title TEXT; new_title TEXT; title_id TEXT;
BEGIN
 IF TG_OP <> 'INSERT' THEN old_title:=OLD."transacaoId"; END IF;
 IF TG_OP <> 'DELETE' THEN new_title:=NEW."transacaoId"; END IF;
 FOR title_id IN SELECT id FROM "Transacao" WHERE id IN (old_title,new_title) ORDER BY id LOOP
  UPDATE "Transacao" SET "updatedAt"=date_trunc('milliseconds',clock_timestamp() AT TIME ZONE 'UTC') WHERE id=title_id;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER hmn_payment_title AFTER INSERT OR UPDATE OR DELETE ON "PagamentoTransacao" FOR EACH ROW EXECUTE FUNCTION hmn_touch_payment_title();
CREATE FUNCTION hmn_validate_intention_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "Transacao" t WHERE t.id=NEW."transacaoId" AND ((NEW.tipo='COMPRA_CRIAR' AND t."compraId"=NEW."compraId" AND t.tipo='SAIDA') OR (NEW.tipo='VENDA_CRIAR' AND t."vendaId"=NEW."vendaId" AND t.tipo='ENTRADA'))) THEN
  RAISE EXCEPTION 'Intention must reference its own operation and title' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hmn_intention_resource BEFORE INSERT OR UPDATE ON "IntencaoOperacional" FOR EACH ROW EXECUTE FUNCTION hmn_validate_intention_resource();

COMMIT;
