// Lixeira: listar o que foi excluído e remover de forma definitiva (item + arquivos, prints e imagens).
// Nada aqui roda sozinho: só a pessoa dona, com sessão, e só depois de confirmar (confirm: true) na tela.
import { sql } from "./db";
import { ApiError, v } from "./http";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Tx = typeof sql;
type Row = Record<string, unknown>;

// Arquivos ligados a um item: o anexo (file_id), os prints da captura (details.capture.screenshots) e as imagens enviadas (item_images).
async function filesByItem(tx: Tx, userId: string, items: Row[]) {
  const out = new Map<string, Set<string>>();
  for (const it of items) {
    const set = new Set<string>();
    if (typeof it.file_id === "string") set.add(it.file_id);
    if (Array.isArray(it.shots)) for (const s of it.shots as Row[]) if (typeof s?.file_id === "string" && UUID.test(s.file_id)) set.add(s.file_id);
    out.set(it.id as string, set);
  }
  if (items.length) {
    const ids = items.map((i) => i.id as string);
    for (const r of await tx`select item_id, file_id from item_images where user_id = ${userId} and item_id = any(${ids})`) out.get(r.item_id as string)?.add(r.file_id as string);
    // Arquivos citados só pelo histórico do próprio item (ex.: print trocado por nova captura, que não está mais em details): sem isto
    // ficariam órfãos em files depois da purga. Mesma busca textual da checagem de uso: qualquer id citado em qualquer ponto do snapshot.
    // Só vira candidato; o delete abaixo só apaga o que existe em files do usuário e ninguém mais cita.
    for (const r of await tx`select item_id::text as item_id, snapshot::text as s from item_history where user_id = ${userId} and item_id = any(${ids})`)
      for (const m of String(r.s).matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)) out.get(r.item_id as string)?.add(m[0]);
  }
  return out;
}

const SELECT_TRASHED = (tx: Tx, userId: string, ids: string[] | null) => tx`
  select id, seq, kind, title, url, domain, deleted_at, file_id,
         case when jsonb_typeof(details->'capture'->'screenshots') = 'array' then details->'capture'->'screenshots' else '[]'::jsonb end as shots
  from items where user_id = ${userId} and deleted_at is not null ${ids ? tx`and id = any(${ids})` : tx``}
  order by deleted_at desc, seq desc`;

export async function listTrash(userId: string) {
  const items = (await SELECT_TRASHED(sql, userId, null)) as unknown as Row[];
  const byItem = await filesByItem(sql, userId, items);
  const all = [...new Set([...byItem.values()].flatMap((s) => [...s]))];
  const sizes = new Map<string, number>();
  if (all.length) for (const f of await sql`select id, size from files where user_id = ${userId} and id = any(${all})`) sizes.set(f.id as string, Number(f.size));
  const rows = items.map((i) => {
    const ids = [...(byItem.get(i.id as string) || [])].filter((f) => sizes.has(f));
    return { id: i.id, seq: i.seq, kind: i.kind, title: i.title, url: i.url, domain: i.domain, deleted_at: i.deleted_at, files: ids.length, bytes: ids.reduce((n, f) => n + sizes.get(f)!, 0) };
  });
  return { items: rows, total: rows.length, files: rows.reduce((n, r) => n + r.files, 0), bytes: rows.reduce((n, r) => n + r.bytes, 0) };
}

// ids ausente = esvaziar a Lixeira inteira (all: true). Só remove o que já está na Lixeira.
export async function purgeTrash(userId: string, body: Row) {
  if (body.confirm !== true) throw new ApiError(400, "Remoção definitiva só depois da confirmação na tela (confirm: true). Nada foi apagado.");
  const ids = body.ids === undefined ? null : v.arr(body.ids, 1000, "ids").map((x) => v.uuid(x));
  if (ids ? !ids.length : body.all !== true) throw new ApiError(400, "Informe ids ou all: true. Nada foi apagado.");
  return sql.begin(async (tx) => {
    const items = (await SELECT_TRASHED(tx as unknown as Tx, userId, ids)) as unknown as Row[];
    if (!items.length) return { items: 0, files: 0, bytes: 0 };
    const byItem = await filesByItem(tx as unknown as Tx, userId, items);
    const candidates = [...new Set([...byItem.values()].flatMap((s) => [...s]))];
    const itemIds = items.map((i) => i.id as string);
    // Primeiro o item (apaga em cascata imagens enviadas, histórico, relações e vínculos); só então os arquivos que nenhum outro item usa.
    await tx`delete from items where user_id = ${userId} and id = any(${itemIds}) and deleted_at is not null`;
    let files = 0, bytes = 0;
    if (candidates.length) {
      const gone = await tx`
        delete from files f where f.user_id = ${userId} and f.id = any(${candidates})
          and not exists (select 1 from items i where i.user_id = f.user_id and i.file_id = f.id)
          and not exists (select 1 from item_images ii where ii.file_id = f.id)
          and not exists (select 1 from items i where i.user_id = f.user_id and jsonb_typeof(i.details->'capture'->'screenshots') = 'array'
                          and i.details->'capture'->'screenshots' @> jsonb_build_array(jsonb_build_object('file_id', f.id::text)))
          -- Histórico dos itens que ficam (a mesclagem guarda o item inteiro, com file_id e prints, e prints trocados por nova captura
          -- só sobrevivem aqui): qualquer menção ao id do arquivo em qualquer ponto do snapshot conta como uso. O histórico dos itens
          -- removidos agora já saiu em cascata acima, então não protege arquivo de ninguém.
          and not exists (select 1 from item_history h where h.user_id = f.user_id and h.snapshot::text like '%' || f.id::text || '%')
        returning f.size`;
      files = gone.length;
      bytes = gone.reduce((n, r) => n + Number(r.size), 0);
    }
    return { items: itemIds.length, files, bytes };
  });
}
