// Apoio aos testes de paginação da Biblioteca: cria usuário de teste e bases sintéticas direto no Postgres.
// Só dados sintéticos. Uso (CLI): node --experimental-strip-types tests/helpers/biblioteca-seed.ts <qtd> [email]   (DATABASE_URL no ambiente)
import postgres from "postgres";
import { randomBytes, scrypt as _scrypt } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
export const SEED_PASSWORD = "senha-forte-123";

export type Db = ReturnType<typeof postgres>;
export const connect = (url = process.env.DATABASE_URL): Db => {
  if (!url) throw new Error("DATABASE_URL ausente");
  return postgres(url.replace(/([?&])channel_binding=[^&]*&?/, "$1").replace(/[?&]$/, ""), { max: 2, onnotice: () => {} });
};

async function hash(pw: string) {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function ensureUser(db: Db, email: string): Promise<string> {
  const [u] = await db`select id from users where email = ${email}`;
  if (u) return u.id as string;
  const [n] = await db`insert into users (email, name, password_hash, email_verified_at) values (${email}, 'Teste paginação', ${await hash(SEED_PASSWORD)}, now()) returning id`;
  return n.id as string;
}

export async function dropUser(db: Db, email: string) {
  await db`delete from users where email = ${email}`;
}

const CATS = ["ia", "dev", "design", "produtividade", "marketing", "dados"];
const TYPES = ["site", "github", "skill", "video", "artigo"];

/**
 * Recria n itens sintéticos do usuário. Propositalmente cheio de EMPATES:
 *  - added_at e updated_at repetem de 3 em 3 itens; títulos repetem a cada 50 (e ~1% sem título);
 *  - priority 0..3; favoritos a cada 7; categorias, tipos, status e links variados; seq único por usuário.
 */
export async function seedItems(db: Db, userId: string, n: number) {
  await db`delete from collections where user_id = ${userId}`;
  await db`delete from items where user_id = ${userId}`;
  await db`
    insert into items (user_id, seq, kind, url, url_normalized, domain, title, summary, content_type, categories, tags, favorite, priority, personal_status, link_status, analysis_status, completeness, added_at, created_at, updated_at, search_doc)
    select ${userId}, g, 'link', 'https://exemplo.test/' || g, 'exemplo.test/' || g, 'exemplo.test',
      case when g % 100 = 0 then null else 'Item sintético ' || lpad((g % 50)::text, 3, '0') || case when g % 9 = 0 then ' ferramenta' else '' end end,
      'Resumo sintético número ' || g || case when g % 5 = 0 then ' sobre automação' else '' end,
      (array['site','github','skill','video','artigo'])[1 + g % 5],
      array[(array['ia','dev','design','produtividade','marketing','dados'])[1 + g % 6]],
      array['t' || (g % 10)], g % 7 = 0, g % 4,
      (array['salvo','em_uso','concluido','quero_estudar'])[1 + g % 4],
      (array['ok','ok','ok','quebrado','pendente'])[1 + g % 5], 'concluida', 'completo',
      timestamptz '2025-01-01 12:00:00+00' + ((g / 3) * interval '1 minute'),
      timestamptz '2025-01-01 12:00:00+00' + ((g / 3) * interval '1 minute'),
      timestamptz '2025-02-01 12:00:00+00' + ((g / 4) * interval '1 minute'),
      setweight(to_tsvector('simple', coalesce(case when g % 100 = 0 then null else 'item sintetico ' || (g % 50) || case when g % 9 = 0 then ' ferramenta' else '' end end, '')), 'A')
        || setweight(to_tsvector('simple', 'resumo sintetico numero ' || g || case when g % 5 = 0 then ' sobre automacao' else '' end), 'C')
    from generate_series(1, ${n}) g`;
}

/** Coleção com os itens de seq <= maxSeq (todos, se omitido). */
export async function seedCollection(db: Db, userId: string, name: string, maxSeq = 1e9): Promise<string> {
  const [c] = await db`insert into collections (user_id, name) values (${userId}, ${name}) returning id`;
  await db`insert into collection_items (collection_id, item_id) select ${c.id}, id from items where user_id = ${userId} and seq <= ${maxSeq}`;
  return c.id as string;
}

// CLI
if (process.argv[1]?.endsWith("biblioteca-seed.ts") && process.argv[2]) {
  (async () => {
    const db = connect();
    const email = process.argv[3] || "paginacao@exemplo.com";
    const uid = await ensureUser(db, email);
    await seedItems(db, uid, Number(process.argv[2]));
    console.log(`ok: ${process.argv[2]} itens para ${email}`);
    await db.end();
  })();
}
