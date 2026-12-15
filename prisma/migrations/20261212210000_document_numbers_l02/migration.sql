BEGIN;
LOCK TABLE "Compra", "Venda" IN SHARE ROW EXCLUSIVE MODE;
CREATE SEQUENCE hmn_folha_number_seq AS bigint NO CYCLE;
CREATE SEQUENCE hmn_pedido_number_seq AS bigint NO CYCLE;
CREATE SEQUENCE hmn_romaneio_number_seq AS bigint NO CYCLE;
DO $$
DECLARE item record; highest numeric;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('Compra','numeroFolha','hmn_folha_number_seq'),
    ('Venda','numeroPedido','hmn_pedido_number_seq'),
    ('Venda','numeroRomaneio','hmn_romaneio_number_seq')
  ) AS v(tab,col,seq) LOOP
    -- Numeric strings outside bigint cannot be produced automatically and
    -- remain untouched. Leading zeros are removed only in this local expression.
    EXECUTE format('SELECT max(CASE WHEN length(n)<=19 THEN n::numeric END)
      FROM (SELECT regexp_replace(btrim(%I), ''^0+'', '''') n FROM %I
      WHERE btrim(%I) ~ ''^[0-9]+$'') s
      WHERE n<>'''' AND (length(n)<19 OR (length(n)=19 AND n<=''9223372036854775807'' COLLATE "C"))',
      item.col,item.tab,item.col) INTO highest;
    IF highest=9223372036854775807 THEN
      RAISE EXCEPTION 'Document sequence % exhausted by historical identifier; no identifiers changed',item.seq;
    END IF;
    PERFORM setval(item.seq::regclass,coalesce(highest,1)::bigint,highest IS NOT NULL);
  END LOOP;
END $$;
CREATE FUNCTION hmn_document_number(kind text, manual text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE seq regclass; key integer; last bigint; called boolean; n text; value bigint;
BEGIN
  CASE kind
    WHEN 'FOLHA' THEN seq:='hmn_folha_number_seq'; key:=1;
    WHEN 'PEDIDO' THEN seq:='hmn_pedido_number_seq'; key:=2;
    WHEN 'ROMANEIO' THEN seq:='hmn_romaneio_number_seq'; key:=3;
    ELSE RAISE EXCEPTION 'Unknown document kind';
  END CASE;
  -- Reservations and manual advances use the same transaction-level lock.
  -- Sequence state is non-MVCC, including after a Serializable snapshot waits.
  PERFORM pg_advisory_xact_lock(746202,key);
  EXECUTE format('SELECT last_value,is_called FROM %s',seq) INTO last,called;
  IF manual IS NULL THEN
    IF last=9223372036854775807 AND called THEN RETURN NULL; END IF;
    value:=nextval(seq);
    RETURN lpad(value::text,greatest(6,length(value::text)),'0');
  END IF;
  IF btrim(manual) ~ '^[0-9]+$' THEN
    n:=regexp_replace(btrim(manual),'^0+','');
    IF n<>'' AND (length(n)<19 OR (length(n)=19 AND n<='9223372036854775807' COLLATE "C")) THEN
      value:=n::bigint;
      IF value>last OR (value=last AND NOT called) THEN PERFORM setval(seq,value,true); END IF;
    END IF;
  END IF;
  RETURN manual;
END $$;
CREATE FUNCTION hmn_track_document_numbers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='Compra' THEN
    IF NEW."numeroFolha" IS NOT NULL THEN
      IF TG_OP='INSERT' OR NEW."numeroFolha" IS DISTINCT FROM OLD."numeroFolha" THEN
        PERFORM hmn_document_number('FOLHA',NEW."numeroFolha");
      END IF;
    END IF;
  ELSE
    -- Acquire both keys even when only one field changes: mixed manual/auto
    -- and UPDATE paths obey the same pedido -> romaneio order.
    PERFORM pg_advisory_xact_lock(746202,2);
    PERFORM pg_advisory_xact_lock(746202,3);
    IF NEW."numeroPedido" IS NOT NULL THEN
      IF TG_OP='INSERT' OR NEW."numeroPedido" IS DISTINCT FROM OLD."numeroPedido" THEN
        PERFORM hmn_document_number('PEDIDO',NEW."numeroPedido");
      END IF;
    END IF;
    IF NEW."numeroRomaneio" IS NOT NULL THEN
      IF TG_OP='INSERT' OR NEW."numeroRomaneio" IS DISTINCT FROM OLD."numeroRomaneio" THEN
        PERFORM hmn_document_number('ROMANEIO',NEW."numeroRomaneio");
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hmn_compra_document_numbers BEFORE INSERT OR UPDATE OF "numeroFolha"
  ON "Compra" FOR EACH ROW EXECUTE FUNCTION hmn_track_document_numbers();
CREATE TRIGGER hmn_venda_document_numbers BEFORE INSERT OR UPDATE OF "numeroPedido","numeroRomaneio"
  ON "Venda" FOR EACH ROW EXECUTE FUNCTION hmn_track_document_numbers();
COMMIT;
