# BACKLOG PRIORIZADO — LinkBase Experience & Quality 2.0

Data da auditoria: 2026-12-10 · Base: `main` @ `080b228` · Ambiente: build de produção local (Next 16), Postgres 16 local, Chrome 1 navegador.
Legenda de evidência: **[V]** verificado em execução (captura, axe, Lighthouse, medição) · **[C]** confirmado por leitura de código (arquivo:linha), reprodução em escala ainda não rodada · **[H]** hipótese, falta verificar (não é defeito confirmado).
Esforço: P (< 2 h) · M (0,5–2 dias) · G (> 2 dias). Nenhum item altera paleta, tipografia, logo ou identidade.
**Aprovação do Renan** = item que, pela regra do /goal, só entra após aprovação explícita (migração, regra de negócio, segurança sensível, produção, dados privados, custo).

## P0 — crítico
Nenhum P0 confirmado. Isolamento entre contas, SSRF e permissões da extensão auditados sem falha (ver AUDITORIA_UX_UI.md §Segurança).

## P1 — alto
| ID | Tela/área | Problema (evidência) | Impacto | Esf. | Correção mínima | Critério de aceite | Aprovação |
|---|---|---|---|---|---|---|---|
| BE-01 | Biblioteca / Coleções | [C] `GET /api/items` limita em 200 (`routes.ts:532`) mas "Carregar mais" pede +80 sempre do offset 0 (`biblioteca/page.tsx:32,147`): com ≥240 o botão continua e nada novo aparece; itens após o 200º inalcançáveis sem filtro. Coleção pede `limit=500` e recebe 200 (`colecoes/page.tsx:80`). | Biblioteca grande "perde" itens na tela | M | Paginar por offset com append; mostrar "N de total"; subir teto ou cursor | Com 1.000 itens, chegar aos 1.000; coleção de 300 mostra 300 | Não |
| BE-02 | Sync offline | [C] `GET /api/sync` corta em 5.000 (`routes.ts:1161`) e o cliente grava `since=agora` (`sync.ts:48`): excedente nunca chega ao espelho offline. | Offline incompleto em bibliotecas >5.000 | M | `has_more`/`next_since`, cliente repete até esgotar | 6.000 itens → 6.000 no IndexedDB | Não |
| BE-03 | Sync offline | [C] `flushOutbox` apaga a operação mesmo com erro/402/limite de 500 (`sync.ts:90`, `routes.ts:1174`). Usuário vê aviso mas perde a edição. | Perda de edição feita offline | M | Remover só ok/conflito; reter falhas transitórias; lotes ≤500 | 600 ops → 2 lotes; erro transitório permanece na fila | Não |
| UX-01 | Início (celular) | [V] CLS 0,375 (meta ≤0,1); Lighthouse mobile Perf 53. `RescueCard` busca `rescue` depois de `home` e devolve `null` até lá, empurrando "Adicionados recentemente" (`Rescue.tsx:15-18`). | Salto de layout na tela mais usada | P | Reservar espaço (esqueleto com altura estável) enquanto `rescue` carrega | CLS Início mobile ≤0,1 em 3 execuções | Não |
| SEC-H1 | Login/registro (produção) | [H] `client-ip.ts` não lê `cf-connecting-ip`; o Worker repassa sem reescrever. Se XFF não chegar, todos caem na chave "local" (lockout global); se vier do cliente, limite por IP é contornável. | Bloqueio coletivo ou limite burlável | P | Verificar em produção; Worker injeta cabeçalho confiável | Dois IPs distintos → chaves distintas | **Sim** (inspeção em produção) |

## P2 — médio
| ID | Área | Problema | Esf. | Correção mínima | Aceite | Aprov. |
|---|---|---|---|---|---|---|
| UX-02 | Configurações | [V] axe **crítico** `select-name`: `<select>` do intervalo de checagem sem nome acessível (`configuracoes/page.tsx:77`). | P | `aria-label` | axe 0 críticos | Não |
| UX-04 | Buscar, Mapa, Compartilhar | [V] sem `<h1>` (axe `page-has-heading-one`). | P | h1 (pode ser `.sr`) | axe sem o achado | Não |
| UX-05 | Global (marca, busca) | [V] axe `label-content-name-mismatch` em 38 nós: `.brand` (`aria-label` "LinkBase — Início" ≠ texto visível) e `.searchpill`. WCAG 2.5.3. | P | `aria-label` começando pelo texto visível | axe 0 | Não |
| UX-06 | Caixa de entrada, Importar | [V] abas "Tudo · 143 / Em análise / Identificar / Dup…" e "Lista/WhatsApp/Favoritos/CSV" cortadas à direita em 390px sem indício de rolagem (Configurações já usa máscara de fade, `globals.css:615`). | P | Reaproveitar a máscara existente | Corte sinalizado em 320–430 px | Não |
| PERF-A | Mapa (celular) | [V] Lighthouse mobile Perf 75, TBT 1,3 s (CPU 4× emulada). [C] 250 ticks síncronos (`mapa/page.tsx:142`, limite 1.500 nós). | M | Ticks em lotes (rAF/worker), aviso "mostrando N de M" | Maior long task <300 ms | Não |
| PERF-B | Início/Biblioteca (celular) | [V] TBT 1,1 s / 0,44 s; Biblioteca LCP 3,0 s (meta 2,5 s) sob emulação. Causa a investigar (cascata `home`→`rescue`→`sync`, bundle de 229 KB). | M | Medir cascata; adiar o que não é crítico | LCP ≤2,5 s, TBT ≤200 ms em mobile emulado | Não |
| BE-04 | Sync | [C] `sync/push` não idempotente (`items.ts:177`): reenvio gera conflito contra a própria edição; Ficha usa versão antiga em PATCHes seguidos. | M | Aceitar patch já refletido; `UPDATE … WHERE version=` | Reenvio 2× = 0 conflitos | **Sim** (semântica de sync) |
| BE-05 | Banco | [C] Faltam índices: `jobs(item_id)`, `project_items(user_id,item_id)`, `collection_items(item_id)`, `items(user_id,added_at desc)`; `jobs` nunca é limpa. | M | Nova migração + limpeza no cron | EXPLAIN sem Seq Scan | **Sim** (migração) |
| BE-06 | Lote/importação | [C] Atualização em lote e importação serial (5 queries + tsvector por item, `routes.ts:700-710`). | M | UPDATE único/INSERT multi-linha | 1.000 favoritos <3 s | Não |
| PERF-01 | Auth | [C] `update sessions set last_seen_at` a cada requisição (`auth.ts:49`). | P | Atualizar só se >5 min | 10 GETs = 1 UPDATE | Não |
| PERF-02 | Paleta de busca | [C] busca semântica (API externa) a cada pausa de digitação; cache de vetores sem limite. | M | `semantic=0` na paleta; LRU | 10 teclas = 0 embeddings | **Sim** (chamada paga/externa) |
| PERF-03 | Todas as listas | [C] `useApi` sem cancelamento; erro 500 mostra estado vazio com CTA "adicionar" (`api.ts:120`). | P | Abort/seq; ramo de erro "Tentar de novo" | 500 forçado mostra erro | Não |
| PERF-04 | Global | [C] `changed()` recarrega Mapa/home/plan a cada job; sync devolve `collectionItems` completo sempre. | M | Escopos + throttle | 50 jobs ≤5 refetches | Não |
| PERF-05 | Biblioteca | [C] abrir a Biblioteca auto-seleciona o 1º item e faz `POST /open` (infla `open_count`, alimenta Resgate). | P | Contar só em clique/foco | 0 POST /open ao abrir | **Sim** (regra de negócio) |
| PWA-01 | PWA/privacidade | [C] 401 só redireciona; IndexedDB/caches ficam após sessão expirada (só "Sair" limpa). | P | `limparLocal()` + apagar shell em 401 | 401 → espelho vazio | **Sim** (privacidade) |
| PWA-02 | SW | [C] `lb-static-v1` nunca é podado (`sw.js:39`). | P | Versionar por build | 1 cache após 3 deploys | Não |
| PWA-03 | SW | [C] `PRECACHE` nunca é enviado: sem shell offline após login novo/Sair. | P | `postMessage` pós-login | Login novo → /biblioteca abre offline | Não |
| PWA-07 | Cloudflare | [H] Worker manda tudo (inclusive `/_next/static`) ao único container; cold start bloqueia estáticos. | M | Cache API para estáticos | Estático sem acordar container | **Sim** (infra/produção) |
| SEC-01 | Restore de backup | [C] `restoreBackup` não valida esquema de `url`/`src` (`backup.ts:144`); `javascript:` vira `<a href>` (`Ficha.tsx:108,113,322,367`). Exige importar backup alheio. | P | `httpUrl()` no restore | `javascript:` não é gravado | **Sim** (segurança) |
| SEC-02 | Exportação CSV | [C] injeção de fórmula (`backup.ts:63`). | P | Prefixar `'` em `= + - @` | Teste de CSV | **Sim** (segurança) |
| SEC-03 | Assistente | [C] histórico com texto de item privado vai ao provedor externo (`assistant.ts:85-96`), contra a política. | P | Omitir histórico que cite privado | Teste de prompt | **Sim** (privacidade) |
| SEC-04 | Auth | [C] reset/troca de senha não revoga `api_tokens` (`routes.ts:230,470`). | P | Revogar no reset | Token antigo → 401 | **Sim** (regra de negócio) |
| SEC-05 | Cron | [C] `CRON_SECRET` aceito em `?secret=` e comparado sem tempo constante (`routes.ts:1320`). | P | Só `Authorization`, `timingSafeEqual` | `?secret=` → 400/401 | **Sim** (segurança) |
| SEC-07 | Headers | [C] CSP só em Report-Only, sem relatório e com `unsafe-inline` (`next.config.ts:22`). | M | Coletar violações → nonce → enforce | CSP ativa sem `unsafe-inline` | **Sim** |
| A11Y-LP | LPs/Login/Privacidade | [V] `landmark-one-main` (/login, /privacidade), `heading-order` (LPs e Coleções), `landmark-unique` (Configurações), `empty-table-header`. | P | `<main>`, níveis de título, `aria-label` único | axe moderado = 0 | Não |

## P3 — baixo
| ID | Área | Problema | Esf. |
|---|---|---|---|
| UX-03 | Configurações › IA | [V] axe contraste 2,35:1 em 2 descrições; causa confirmada: `opacity: 0.5` no estado desabilitado (`configuracoes/page.tsx:132`). Texto de componente inativo é isento pela WCAG 1.4.3, mas o motivo de estar desabilitado precisa ser legível → mover a opacidade só para o controle, mantendo `--muted` no texto (sem mudar paleta). | P |
| UX-07 | Buscar 390 px | [V] filtro "Tipo" cortado e placeholder truncado ("…finalidade ou fa…"). | P |
| UX-08 | Início 2560×1080 | [V] conteúdo ocupa só a metade esquerda; resto vazio (composição, sem mudar tokens). | P |
| UX-09 | Entrada | [V] axe `target-size`: 28 linhas `.rel` com 21 px de altura (WCAG 2.5.8). | P |
| PERF-06 | Biblioteca/Busca | [C] sem virtualização; busca corta em 60 sem "mais resultados". | M |
| PWA-04 | SW | [C] CSS das fontes Google nunca entra no cache (resposta opaca). | P |
| PWA-05 | PWA desktop | [C] `window-controls-overlay` sem `env(titlebar-area-*)`. | P |
| PWA-06 | Share target | [C/H] sem fallback quando o SW não controla `/compartilhar`; slot único. | P |
| BE-07 | Sync | [C] projetos/prompts excluídos e itens purgados não saem do espelho. | M |
| BE-08 | Extensão | [C] fila sobrescrita durante flush; descarta 4xx sem aviso (`lib.js:129,156`). | M |
| BE-09 | Lixeira | [C] sem limite/paginação; histórico sem retenção. | M |
| SEC-06 | Login | [C] redirect aberto `//evil.com` (`login/page.tsx:71`). | P |
| SEC-08 | Cadastro | [C] enumeração de contas (409 e tempo de login). | M |
| SEC-09 | API | [C] defesa em profundidade em `collection_remove` e `push/subscribe`. | P |
| SEC-10 | Privacidade | [C] Google Fonts em todas as páginas; política não cita imagens de capa de terceiros. Auto-hospedar as MESMAS fontes só com aprovação (muda entrega, não tipografia). | M |
| SEC-11 | Logs | [C] `console.error("[api]", e)` pode trazer trecho de SQL. | P |
| SEC-H2…H5 | Vários | [H] ver AUDITORIA_UX_UI.md §Segurança (APP_URL/Secure, URL completa da extensão, caches após expiração, sessão 60 d). | — |

## Itens que NÃO foram propostos (conflitam com a restrição de identidade)
- Trocar `--muted`/paleta para ganhar contraste → resolvido apenas por composição (UX-03).
- Substituir fontes por outras (SEC-10 só prevê hospedar as mesmas).
