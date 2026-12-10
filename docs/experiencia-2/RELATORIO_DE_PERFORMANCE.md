# RELATÓRIO DE PERFORMANCE — baseline (antes de qualquer alteração)

Ferramenta: Lighthouse (instalado fora do repo, em /tmp) sobre **build de produção local** (`next start`, sem CDN/HTTP2/Cloudflare), Chrome headless, 164 itens + 29 relações + 4 projetos de teste. Perfil *mobile* = emulação padrão do Lighthouse (CPU 4× mais lenta, rede 4G simulada); *desktop* = preset desktop. Sessão autenticada por cookie nas telas logadas.

## Resultados
| Tela | Perfil | Perf | A11y | Boas práticas | SEO | LCP (ms) | CLS | TBT (ms) | FCP (ms) |
|---|---|---|---|---|---|---|---|---|---|
| /biblioteca | desktop | 100 | 100 | 100 | 100 | 589 | 0.0 | 0 | 212 |
| /conheca | desktop | 100 | 100 | 100 | 100 | 248 | 0 | 0 | 248 |
| /ficha | desktop | 100 | 100 | 100 | 100 | 620 | 0 | 0 | 220 |
| / | desktop | 94 | 100 | 100 | 100 | 663 | 0.145 | 10 | 218 |
| /login | desktop | 100 | 98 | 100 | 100 | 214 | 0.007 | 0 | 214 |
| /lp/estudos | desktop | 100 | 98 | 100 | 100 | 247 | 0 | 0 | 247 |
| /mapa | desktop | 88 | 100 | 100 | 100 | 687 | 0 | 290 | 221 |
| /biblioteca | mobile | 83 | 100 | 100 | 100 | 3028 | 0 | 436 | 758 |
| /conheca | mobile | 96 | 100 | 100 | 100 | 908 | 0 | 219 | 908 |
| /ficha | mobile | 93 | 100 | 100 | 100 | 2866 | 0 | 177 | 755 |
| / | mobile | 53 | 100 | 100 | 100 | 3110 | 0.375 | 1123 | 770 |
| /login | mobile | 89 | 98 | 100 | 100 | 2406 | 0.077 | 326 | 767 |
| /lp/estudos | mobile | 100 | 98 | 100 | 100 | 917 | 0 | 48 | 917 |
| /mapa | mobile | 75 | 100 | 100 | 100 | 775 | 0 | 1297 | 775 |

## Leitura contra as metas do /goal (Perf ≥90, A11y ≥95, LCP ≤2,5 s, INP ≤200 ms, CLS ≤0,1)
| Meta | Situação |
|---|---|
| Perf ≥90 | **Falha**: Início mobile 53, Mapa mobile 75, Biblioteca mobile 83, Login mobile 89, Mapa desktop 88. |
| A11y ≥95 | Atende em todas as telas medidas (98–100). Mas o axe acha 1 crítico que o Lighthouse não pontua (ver RELATORIO_DE_ACESSIBILIDADE). |
| LCP ≤2,5 s | **Falha em mobile emulado**: Início 3,1 s, Biblioteca 3,0 s, Ficha 2,9 s, Login 2,4 s (limite). Desktop OK (<0,7 s). |
| CLS ≤0,1 | **Falha**: Início mobile 0,375 (causa confirmada: `RescueCard` sem espaço reservado) e desktop 0,145. |
| INP ≤200 ms | **Não medido** — Lighthouse em modo navegação não mede INP; TBT é só proxy. Exige teste com interação real (próxima etapa). |

## Causas investigadas
- **CLS Início** [V]: o único deslocamento é o `<section>` "Adicionados recentemente"; o `RescueCard` (`src/components/Rescue.tsx:15-18`) faz outra requisição (`rescue`) e retorna `null` até chegar, e depois empurra a lista. → UX-01.
- **TBT/LCP mobile** [V]: o maior chunk (`39_….js`, 229 KB/71 KB gz) responde por 0,6–2,1 s de *scripting* sob CPU 4×; 26 KB não usados. Início faz cascata `home` → `rescue` → `sync` (12,7 KB). → PERF-B.
- **Mapa** [V]+[C]: chunk do grafo soma 2,3 s de bootup; simulação síncrona de 250 ticks. → PERF-A.
- **Bundle**: sem import pesado no cliente (d3-force só em /mapa); `/_next/static` imutável (1 ano); `/api` com `no-store`.

## Pendências de medição (NÃO declaradas como aprovadas)
INP real; biblioteca grande (≥1.000 / ≥5.000 itens — o seed tem 164); latência de busca; produção (getlinkbase.app, Cloudflare Containers com cold start; o sandbox não alcança o domínio); rede real em celular; consumo de memória do Mapa. Números locais não representam produção.
