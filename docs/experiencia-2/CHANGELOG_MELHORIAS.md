# CHANGELOG DE MELHORIAS

| Data | Etapa | Mudança | Evidência | Identidade |
|---|---|---|---|---|
| 2026-12-10 | 1 — Auditoria | Criação desta documentação e baseline (nenhuma alteração de código, CSS, assets ou dados de produção). | `docs/experiencia-2/` | Preservada (nenhum arquivo de interface tocado) |
| 2026-12-10 | 2 — BE-03/04 | Fila offline sem perda silenciosa; push idempotente; "Alterações não aplicadas" | `tests/sync-fila.spec.ts` 8/8 | Preservada |
| 2026-12-10 | 2 — BE-01 | Paginação por cursor; "Carregar mais" passa de 200 | `tests/paginacao-biblioteca.spec.ts` | Preservada |
| 2026-12-10 | 2 — BE-02/PWA-01 | Sync paginado e retomável; política de sessão/troca de conta | `sync-grande`, `sync-sessao` | Preservada |
| 2026-12-10 | 2 — UX-01 | CLS da Início 0,375/0,145 → 0/0 | Lighthouse + `estabilidade-visual-a11y` | Preservada (capturas comparadas) |
| 2026-12-10 | 2 — UX-02/04/05 | a11y: select com nome, h1, nome acessível = texto visível; axe 51 → 27, 0 críticas | `dados/axe-depois.json` | Preservada |

Detalhes e itens pendentes: `ETAPA2_RELATORIO.md`.

(Texto original da Etapa 1:) Nenhuma melhoria implementada ainda. Cada lote da Etapa 2 entra aqui com ID do backlog, commit, teste e comparação antes/depois.
