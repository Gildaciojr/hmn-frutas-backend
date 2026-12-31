import { Prisma } from '@prisma/client';
import type { ConsultarCentralDto } from './dto';

/**
 * Consulta da Central de Comprovantes: apenas localiza e pagina os documentos que já existem. Os dados
 * exibidos vêm da mesma leitura usada para emitir o PDF, então lista e documento não divergem.
 */

const FUSO_NEGOCIO = '-03:00';
const ACENTOS = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const SEM_ACENTO = 'aaaaaeeeeiiiiooooouuuucn';

const semAcento = (expressao: Prisma.Sql) =>
  Prisma.sql`translate(lower(${expressao}), ${ACENTOS}, ${SEM_ACENTO})`;

/** Palavras da pesquisa, sem acento e sem caixa; todas precisam aparecer no documento. */
export function termosDaBusca(busca: string | undefined): string[] {
  return (busca ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[\s·]+/)
    .filter(Boolean);
}

/** Limites do dia civil de Brasília, em UTC (como as datas são gravadas), sem depender do servidor. */
function instante(ymd: string, diasDepois = 0): Prisma.Sql {
  const data = new Date(`${ymd}T00:00:00${FUSO_NEGOCIO}`);
  data.setUTCDate(data.getUTCDate() + diasDepois);
  return Prisma.sql`(${data.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}

const numero = (prefixo: Prisma.Sql, id: Prisma.Sql) =>
  Prisma.sql`${prefixo} || '-' || substr(replace(${id}, '-', ''), 1, 4) || '-' || substr(replace(${id}, '-', ''), 5, 4) || '-' || substr(replace(${id}, '-', ''), 9, 4)`;

/**
 * Textos pesquisáveis, montados uma única vez por consulta (e somente quando há pesquisa): nome atual e
 * nomes anteriores do cadastro (o comprovante antigo traz o nome da época) e as referências impressas.
 */
const textosDaBusca = Prisma.sql`,
    nomes AS (
      SELECT cp_tipo, cp_id, string_agg(nome, ' ') AS nomes FROM (
        SELECT 'FORNECEDOR' AS cp_tipo, f.id AS cp_id, concat_ws(' ', f.nome, f.sobrenome) AS nome FROM "Fornecedor" f
        UNION ALL
        SELECT 'CLIENTE', c.id, c.nome FROM "Cliente" c
        UNION ALL
        SELECT CASE a.entidade WHEN 'Cliente' THEN 'CLIENTE' ELSE 'FORNECEDOR' END, a."entidadeId", concat_ws(' ', a.antes->>'nome', a.antes->>'sobrenome')
          FROM "AuditoriaOperacional" a WHERE a.entidade IN ('Cliente', 'Fornecedor') AND a.antes->>'nome' IS NOT NULL
      ) todos GROUP BY cp_tipo, cp_id
    ),
    referencias_proprias AS (
      SELECT o.id, concat_ws(' ',
        CASE WHEN oc.id IS NOT NULL THEN concat_ws(' ', 'compra folha', oc."numeroFolha") END,
        CASE WHEN ov.id IS NOT NULL THEN concat_ws(' ', 'venda romaneio', ov."compraOrigemNumeroFolha", ov."numeroRomaneio", 'pedido', ov."numeroPedido") END,
        CASE WHEN oc.id IS NULL AND ov.id IS NULL THEN o.descricao END) AS texto
      FROM "Transacao" o
      LEFT JOIN "Compra" oc ON oc.id = o."compraId"
      LEFT JOIN "Venda" ov ON ov.id = o."vendaId"
    ),
    referencias_acordo AS (
      SELECT at."acordoId" AS acordo_id, string_agg(r.texto, ' ') AS texto
      FROM "AcordoTitulo" at JOIN referencias_proprias r ON r.id = at."transacaoId"
      GROUP BY at."acordoId"
    ),
    referencias AS (
      SELECT t.id AS titulo_id, concat_ws(' ',
        CASE WHEN t."acordoOrigemId" IS NOT NULL THEN 'acordo financeiro ' || substr(t."acordoOrigemId", 1, 8) END,
        r.texto, ra.texto) AS texto
      FROM "Transacao" t
      JOIN referencias_proprias r ON r.id = t.id
      LEFT JOIN referencias_acordo ra ON ra.acordo_id = t."acordoOrigemId"
    ),
    pesquisaveis AS (
      SELECT d.*, ${semAcento(Prisma.sql`concat_ws(' ', CASE WHEN d.cp_id IS NULL THEN d.snapshot ELSE n.nomes END, d.numeros, rf.texto)`)} AS texto
      FROM documentos d
      LEFT JOIN nomes n ON n.cp_tipo = d.cp_tipo AND n.cp_id = d.cp_id
      LEFT JOIN referencias rf ON rf.titulo_id = d.titulo_id
    )`;

export function consultaDaCentral(filtros: ConsultarCentralDto) {
  const condicoes: Prisma.Sql[] = [Prisma.sql`TRUE`];
  const tipo = filtros.tipo ?? 'TODOS';
  if (tipo === 'ESTORNOS') condicoes.push(Prisma.sql`d.categoria = 'E'`);
  if (tipo === 'PAGAMENTOS' || tipo === 'RECEBIMENTOS')
    condicoes.push(
      Prisma.sql`d.categoria = 'L' AND d.tipo = ${tipo === 'PAGAMENTOS' ? 'SAIDA' : 'ENTRADA'}`,
    );
  if (filtros.clienteId)
    condicoes.push(
      Prisma.sql`d.cp_tipo = 'CLIENTE' AND d.cp_id = ${filtros.clienteId}`,
    );
  if (filtros.fornecedorId)
    condicoes.push(
      Prisma.sql`d.cp_tipo = 'FORNECEDOR' AND d.cp_id = ${filtros.fornecedorId}`,
    );
  if (filtros.forma) condicoes.push(Prisma.sql`d.forma = ${filtros.forma}`);
  if (filtros.de) condicoes.push(Prisma.sql`d.data >= ${instante(filtros.de)}`);
  if (filtros.ate)
    condicoes.push(Prisma.sql`d.data < ${instante(filtros.ate, 1)}`);
  const termos = termosDaBusca(filtros.busca);
  for (const termo of termos)
    condicoes.push(
      Prisma.sql`d.texto LIKE ${`%${termo.replace(/[\\%_]/g, '\\$&')}%`}`,
    );

  // Um documento por lançamento (os de uma mesma operação formam um grupo só) e um por estorno.
  const documentos = Prisma.sql`
    WITH operacoes AS (
      SELECT o.id AS operacao_id, item->>'pagamentoId' AS pagamento_id
      FROM "AuditoriaOperacional" o
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(o.depois::jsonb #> '{operacao,itens}') = 'array' THEN o.depois::jsonb #> '{operacao,itens}' ELSE '[]'::jsonb END
      ) item
      WHERE o.entidade = 'PagamentoSelecionado' AND o.acao = 'PAGAMENTO'
        AND jsonb_array_length(CASE WHEN jsonb_typeof(o.depois::jsonb #> '{operacao,itens}') = 'array' THEN o.depois::jsonb #> '{operacao,itens}' ELSE '[]'::jsonb END) > 1
    ),
    pessoas AS (
      SELECT p.id, p."transacaoId" AS titulo_id, p."pagoEm" AS data, p."formaPagamento"::text AS forma, t.tipo::text AS tipo,
        CASE WHEN p."clienteId" IS NULL AND p."fornecedorId" IS NULL THEN antes.fornecedor_id ELSE p."fornecedorId" END AS of,
        CASE WHEN p."clienteId" IS NULL AND p."fornecedorId" IS NULL THEN antes.cliente_id ELSE p."clienteId" END AS oc,
        t."fornecedorId" AS tf, t."clienteId" AS tc,
        NULLIF(btrim(CASE WHEN c.id IS NOT NULL THEN c."clienteNomeSnapshot" ELSE v."clienteNomeSnapshot" END), '') AS snapshot,
        c.id IS NOT NULL AS de_compra
      FROM "PagamentoTransacao" p
      JOIN "Transacao" t ON t.id = p."transacaoId"
      LEFT JOIN "Compra" c ON c.id = t."compraId"
      LEFT JOIN "Venda" v ON v.id = t."vendaId"
      LEFT JOIN LATERAL (
        SELECT a.antes->>'fornecedorId' AS fornecedor_id, a.antes->>'clienteId' AS cliente_id
        FROM "AuditoriaOperacional" a
        WHERE p."clienteId" IS NULL AND p."fornecedorId" IS NULL
          AND a.entidade = 'Transacao' AND a."entidadeId" = t.id AND a.antes IS NOT NULL
          AND a."createdAt" > COALESCE((SELECT min(r."createdAt") FROM "AuditoriaOperacional" r WHERE r.entidade = 'PagamentoTransacao' AND r."entidadeId" = p.id), p."createdAt")
        ORDER BY a."createdAt" LIMIT 1
      ) antes ON TRUE
      WHERE p.valor > 0
    ),
    lancamentos AS (
      SELECT id, titulo_id, data, forma, tipo, snapshot,
        CASE
          WHEN tipo = 'SAIDA' THEN CASE WHEN of IS NOT NULL THEN 'FORNECEDOR' WHEN oc IS NOT NULL THEN 'CLIENTE' WHEN tf IS NOT NULL THEN 'FORNECEDOR' WHEN tc IS NOT NULL THEN 'CLIENTE' WHEN de_compra THEN 'FORNECEDOR' ELSE 'CLIENTE' END
          ELSE CASE WHEN oc IS NOT NULL THEN 'CLIENTE' WHEN of IS NOT NULL THEN 'FORNECEDOR' WHEN tc IS NOT NULL THEN 'CLIENTE' WHEN tf IS NOT NULL THEN 'FORNECEDOR' WHEN de_compra THEN 'FORNECEDOR' ELSE 'CLIENTE' END
        END AS cp_tipo,
        CASE WHEN tipo = 'SAIDA' THEN COALESCE(of, oc, tf, tc) ELSE COALESCE(oc, of, tc, tf) END AS cp_id
      FROM pessoas
      WHERE COALESCE(of, oc, tf, tc, snapshot) IS NOT NULL
    ),
    documentos AS (
      SELECT 'L' AS categoria, COALESCE(o.operacao_id, l.id) AS grupo, l.id AS pagamento_id, l.titulo_id, l.data, l.forma, l.tipo, l.cp_tipo, l.cp_id, l.snapshot,
        concat_ws(' ', ${numero(Prisma.sql`CASE l.tipo WHEN 'SAIDA' THEN 'PAG' ELSE 'REC' END`, Prisma.sql`l.id`)},
          ${numero(Prisma.sql`CASE l.tipo WHEN 'SAIDA' THEN 'PAG' ELSE 'REC' END`, Prisma.sql`o.operacao_id`)}) AS numeros
      FROM lancamentos l LEFT JOIN operacoes o ON o.pagamento_id = l.id
      UNION ALL
      SELECT 'E', 'E:' || l.id, l.id, l.titulo_id, r."pagoEm", l.forma, l.tipo, l.cp_tipo, l.cp_id, l.snapshot,
        concat_ws(' ', ${numero(Prisma.sql`'EST'`, Prisma.sql`r.id`)}, ${numero(Prisma.sql`CASE l.tipo WHEN 'SAIDA' THEN 'PAG' ELSE 'REC' END`, Prisma.sql`l.id`)})
      FROM lancamentos l
      JOIN "AuditoriaOperacional" e ON e.entidade = 'EstornoPagamento' AND e."entidadeId" = l.id
      JOIN "PagamentoTransacao" r ON r.id = e.depois->>'estornoId' AND r."transacaoId" = l.titulo_id
    )${termos.length ? textosDaBusca : Prisma.empty},
    encontrados AS (
      SELECT d.grupo, max(d.data) AS data, min(d.pagamento_id) AS pagamento_id, min(d.categoria) AS categoria
      FROM ${termos.length ? Prisma.sql`pesquisaveis` : Prisma.sql`documentos`} d
      WHERE ${Prisma.join(
        condicoes.map((condicao) => Prisma.sql`(${condicao})`),
        ' AND ',
      )}
      GROUP BY d.grupo
    )`;

  return {
    total: Prisma.sql`${documentos} SELECT count(*)::int AS total FROM encontrados`,
    pagina: (limite: number, deslocamento: number) =>
      Prisma.sql`${documentos} SELECT grupo, pagamento_id AS "pagamentoId", categoria FROM encontrados ORDER BY data DESC, grupo DESC LIMIT ${limite} OFFSET ${deslocamento}`,
  };
}
