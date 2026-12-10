# ETAPA 2 — Estabilidade, Integridade de Dados e Correções Prioritárias

Branch `etapa2/estabilidade-integridade` (sobre `docs/experiencia-quality-2-auditoria`, PR #50). **Sem deploy, sem merge, sem migração, sem dependência nova, sem CSS/paleta/tipografia/logo alterados.** Dados sintéticos só em testes.

## 1. Resumo
| Missão | Resultado |
|---|---|
| BE-03 fila offline | **Perda irrecuperável confirmada → reclassificado P0.** Corrigido; 8/8 testes de regressão (falhavam 8/8 antes) |
| BE-01 paginação | Causa confirmada e corrigida; 199/200/201/500/1.000/5.000/10.000 itens sem omitidos, duplicados ou inalcançáveis |
| BE-02 sync grande | Truncamento silencioso em 5.000 corrigido (sync paginado por cursor, retomável); testado até 12.000 |
| PWA-01 | Falha real encontrada (fila de A podia ser enviada sob a sessão de B); política definida e testada |
| SEC-H1 | **Hipótese não confirmada** (ver `ETAPA2_SEC_H1_IP_REAL.md`); nada alterado em infra |
| UX-01 CLS Início | Mobile 0,375 → **0**; desktop 0,145 → **0** (Lighthouse, 3 execuções cada) |
| UX-02/04/05 | axe: 51 → 27 ocorrências; **0 críticas** (`select-name`, `page-has-heading-one`, `label-content-name-mismatch` zerados) |

## 2. Causas-raiz confirmadas
**BE-03 (P0).** `flushOutbox` (`sync.ts`) fazia `idb.del("outbox")` para toda op que recebia resposta, inclusive `ok:false` (402, validação, erro de banco), e `sync/push` cortava `ops.slice(0,500)` sem avisar. Nota/link/edição barrado ou além da 500ª era apagado do aparelho e nunca chegava ao servidor. Também: ops vencidas (>14 d) e de outra conta eram apagadas em silêncio.
**BE-01.** "Carregar mais" refazia o pedido do offset 0 com `limit+80`; o servidor limita em 200 → botão visível, nada novo. Coleção pedia 500 e recebia 200 sem aviso. Ordenações `title/updated/priority/oldest` sem desempate (496 ids únicos em 500). Busca `q` ignorava `offset`.
**BE-02.** `GET /api/sync` limitava em 5.000 e o cliente gravava `since=agora`: o excedente nunca chegava ao espelho. Não há limite legítimo de plano no sync.
**PWA-01.** 401 só redirecionava (espelho legível ficava). `flushOutbox` rodava antes de `syncDown` e comparava `op.account` com a conta do **espelho** (antiga): após expiração + login de outra conta, pendências de A passavam como "próprias". "Sair" apagava a fila sem avisar. Caches do SW: varridos; guardam só o casco genérico (nenhum dado de conta).
**UX-01.** `RescueCard` buscava `rescue` depois de `home` e devolvia `null` até chegar, empurrando a lista. Agora o estado é elevado à página e a lista só sai do esqueleto quando `rescue` assentou.
**UX-02/04/05.** `<select>` sem nome; Buscar/Mapa/Compartilhar sem `<h1>`; `aria-label` da marca e do cartão da biblioteca diferentes do texto visível (WCAG 2.5.3).

## 3. Correções implementadas (por commit)
| Commit | Conteúdo |
|---|---|
| `e20d1c7`, `c184cd0` | CLS da Início; a11y UX-02/04/05 (nome acessível por texto visível + `.sr`) |
| `395c337`…`60d94ed`, `db0d020` | BE-01: cursor keyset + desempate por `seq`, `has_more/next_cursor/limit efetivo`, `usePagedList`, "Carregar mais" funcional (Biblioteca, Coleção, Buscar), aviso de teto da busca (200 mais relevantes) |
| `b27d556`, `a5e67a8`, `aa4cc4e` | BE-03/BE-04/BE-02/PWA-01: fila só sai se ok/conflito; transitórios com backoff (30 s–2 h); permanentes ficam `rejected` com a edição preservada; lotes ≤500 ops/~1 MB casados por `qid`; `remaining` no push; patch idempotente com `version = base`; sync por cursor retomável; "Alterações não aplicadas" (Tentar de novo / Copiar / Descartar); política de sessão (401 esvazia só o espelho; fila e conta dona ficam); Sair tenta enviar e pergunta antes de descartar |
| `e8fce2a` | Documento SEC-H1 |

## 4. Antes/depois
| Métrica | Antes | Depois |
|---|---|---|
| CLS Início mobile / desktop (Lighthouse) | 0,375 / 0,145 | 0 / 0 (3 execuções) |
| CLS no teste automatizado, código antigo → novo | 0,387 / 0,131 | passa (≤0,1) |
| axe: ocorrências / críticas | 51 / 1 | 27 / 0 |
| axe `label-content-name-mismatch` | 19 | 0 |
| axe `page-has-heading-one` | 6 | 0 |
| Lighthouse Início desktop Perf / A11y | — / ≥95 | 97–100 / 100 |
| Lighthouse Início mobile Perf / A11y | 53 / ≥95 | 65–83 / 100 (LCP 2,8–3,2 s, TBT 0,5–2,2 s sob CPU 4×; **meta Perf ≥90 e LCP ≤2,5 s ainda não atingida**) |
| Biblioteca com 500 itens, ordenar por título | 496/500 ids únicos | 500/500 |
| Fila offline: 600 ops | 500 criadas, 100 apagadas | 600 criadas (2 lotes) |
| Página de 200 itens, base de 10.000 | n/a | p50 46 ms / p95 95 ms (API) |

Capturas: `EVIDENCIAS_ANTES_DEPOIS/depois/` (6 telas × 4 resoluções, mesma base do baseline; Início 390×844 conferida visualmente igual). Dados: `dados/axe-depois.json`, `dados/lighthouse-depois/`.

## 5. Testes adicionados
`tests/sync-fila.spec.ts` (8), `tests/sync-grande.spec.ts` (7), `tests/sync-sessao.spec.ts` (5), `tests/paginacao-biblioteca.spec.ts` (33 em 199/200/201/500; 1.000/5.000/10.000 com `PAG_GRANDE=1`), `tests/estabilidade-visual-a11y.spec.ts` (6), `tests/client-ip.spec.ts` (4), `tests/helpers/biblioteca-seed.ts`. Testes de sync usam `SYNC_TEST_DB` (padrão `linkbase_sync`). Um teste existente (`e2e` "sair apaga o espelho local") ganhou 1 clique em "Sair e descartar" porque Sair agora pergunta quando há pendência.

## 6. Regressão (build integrado, banco limpo, `next start`)
| Suíte | Resultado |
|---|---|
| e2e + ux-conexao + ux-telas + estabilidade + client-ip | 42/42 (3 falhas intermitentes de `ux-telas` eram o limitador de login; passam isoladas com `rate_limits` limpo). "Sair apaga o espelho local" passa |
| sync-fila + sync-grande + sync-sessao | 20/20 |
| paginacao-biblioteca (199–500) + restantes na mesma rodada | 41/41 (4 falhas iniciais = `SYNC_TEST_DB` não apontava para o banco do servidor; passam com a variável) |
| seguranca, extension | 5/5, 8/8 |
| access | 6/7 — o nº 7 exige configuração de servidor que este ambiente não tem (409 ao registrar) |
| signup, exportacao, retencao, backup-arquivos, pro-aviso, ux-login, share | **Não conclusivo aqui**: exigem servidor com `ALLOW_SIGNUP`, Resend de fixtures etc. (declarado no cabeçalho dos specs). No ambiente do agente de sync `share` deu 20/21 (o nº 11, SSRF, falha por `LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true`) |
| plans, monetizacao | Não executados (exigem build com `FREE_MAX_ITEMS` reduzido) |
| connect*, assistant-api, office* | Não executados nesta rodada |
A CI do PR roda o conjunto oficial; conferir antes do merge.

## 7. Riscos remanescentes
- Op enfileirada offline logo após login e antes do 1º `syncDown` pode ficar carimbada com a conta anterior (fica guardada, não perdida).
- Sessão expirada **offline** não é detectável: o espelho segue legível até a próxima chamada online.
- `localSearch` carrega todo o IndexedDB em memória (bases >5.000 itens).
- DOM sem virtualização: ~113 mil nós com 10.000 itens carregados; confortável até ~1.000, pesado >3.000 (PERF-06).
- Busca mostra só os 200 resultados mais relevantes (agora avisa).
- `heading-order` subiu de 12 para 14 ocorrências (novos `h1` em Buscar/Mapa/Compartilhar expõem saltos de nível já existentes); tratar em A11Y-LP.
- Não testado: Edge, Firefox, Safari, Android/iOS reais, PWA instalado, produção, leitor de tela, UI "Alterações não aplicadas" com dados reais (só componente via build/tsc).
- `create` com URLs inválidas dentro do texto continua descartando só os trechos inválidos.

## 8. Decisões que exigem sua autorização (nada foi feito)
1. **Regra de negócio de Sair:** agora pergunta quando há trabalho não enviado (antes descartava em silêncio).
2. **Privacidade × não perder trabalho:** pendência de outra conta fica retida até 14 dias no IndexedDB do aparelho (invisível e nunca enviada sob outra sessão).
3. **Esvaziar o espelho a cada 401:** custo = download completo ao relogar.
4. **Semântica de sync:** patch já refletido = ok (idempotente); edições em cadeia por versão-base.
5. Índice opcional `items(user_id, added_at desc, seq desc)` (não criado; ganho só >~50 mil itens/usuário) e índice `(user_id, updated_at, id)` do sync (não criado).
6. SEC-H1: verificação em produção (um `GET` de diagnóstico) e/ou cabeçalho confiável injetado pelo Worker — altera infraestrutura.
7. Subir o teto de 200 da busca (reestrutura ranking).
8. Merge do PR #50 e deste PR = deploy em produção.

## 9. Pendências para a Etapa 3
Perf mobile Início (65–83 → ≥90; LCP), PERF-A/B, PERF-06 (virtualização), UX-06, UX-03/07/08/09, A11Y-LP (`heading-order`, `landmark`, `target-size`, contraste em Configurações), BE-05/06/07/08/09, PERF-01…05, PWA-02/03/07, SEC-01…05/07, SEC-06/08…11, SEC-H2…H5; testes em navegadores/dispositivos reais; leitor de tela.

## 10. Status individual dos achados
Legenda: ✅ corrigido e testado · 🟡 parcial · ⏳ pendente (Etapa 3) · ❓ hipótese não confirmada
| ID | Status | Observação |
|---|---|---|
| BE-01 | ✅ | Paginação por cursor; testes 199–10.000 |
| BE-02 | ✅ | Sync paginado e retomável; testes até 12.000 |
| BE-03 | ✅ | **Reclassificado P0**; fila recuperável; 8 testes |
| UX-01 | ✅ | CLS 0 / 0 |
| SEC-H1 | ❓ | Não confirmada; sem mudança de infra |
| UX-02 | ✅ | `select-name` zerado |
| UX-04 | ✅ | `h1` em Buscar/Mapa/Compartilhar |
| UX-05 | ✅ | `label-content-name-mismatch` 19 → 0 |
| UX-06 | ⏳ | |
| PERF-A, PERF-B | ⏳ | Perf mobile Início 65–83 |
| BE-04 | ✅ | Patch idempotente, `version = base`, sem conflito duplicado |
| BE-05, BE-06 | ⏳ | BE-05 exige migração (aprovação) |
| PERF-01, PERF-02, PERF-03, PERF-04, PERF-05 | ⏳ | |
| PWA-01 | ✅ | Política + 5 testes; decisões 2–3 aguardam aval |
| PWA-02, PWA-03, PWA-07 | ⏳ | |
| SEC-01, SEC-02, SEC-03, SEC-04, SEC-05, SEC-07 | ⏳ | Exigem aprovação (segurança/regra de negócio) |
| A11Y-LP | ⏳ | `heading-order` 14, `landmark-*`, `region` |
| UX-03 | ⏳ | Contraste 2,35:1 (1 ocorrência) |
| UX-07, UX-08, UX-09 | ⏳ | `target-size` em /entrada (2) |
| PERF-06 | 🟡 | "Mostrar mais resultados" e aviso de teto feitos; virtualização pendente |
| PWA-04, PWA-05, PWA-06 | ⏳ | |
| BE-07, BE-08, BE-09 | ⏳ | |
| SEC-06, SEC-08, SEC-09, SEC-10, SEC-11 | ⏳ | |
| SEC-H2…H5 | ⏳ | Hipóteses; sem verificação nesta etapa |
