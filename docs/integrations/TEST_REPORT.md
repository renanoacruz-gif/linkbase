# Relatório de testes — LinkBase Connect

Data: 27/11/2026 · Ramo `feat/linkbase-connect` (base `285be4c`) · build de produção, Postgres 16 real, **um banco novo por arquivo**, Chrome do sistema.

## 1. Resultado

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | Sem erros |
| `connect-unit.spec.ts` (21, sem servidor) | **21 aprovados** |
| `connect.spec.ts` (15, Connect ligado, `LB_CONNECT_EXPORT_PER_HOUR=20`) | **15 aprovados** |
| `connect-closed.spec.ts` (1, Connect desligado) | **1 aprovado** |
| `connect-ui.spec.ts` (2: tela, token usado na API, confirmação de exportação, 375/768/1280 px sem rolagem horizontal) | **2 aprovados** |
| **Novos: total** | **39/39** |
| Regressão: `e2e.spec.ts` (reexecutado após a tela) | 18/18 |
| Regressão: `extension.spec.ts` | 7/7 |
| Regressão: `share.spec.ts` | 21/21 |
| Regressão: `assistant-api.spec.ts` | 12/12 |
| Regressão: `plans.spec.ts` | 6/6 |
| Regressão: `signup.spec.ts` | 10/10 |
| Regressão: `access.spec.ts` | 7/7 (com `APP_SECRET`) |
| Regressão: `office.spec.ts` | 11/11 (com `APP_SECRET`) |
| Regressão: `office-closed.spec.ts` | 2/2 |
| Regressão: `office-github.spec.ts` | 2 aprovados, **1 falha pré-existente**, 1 não executado (dependente) |

Nenhuma regressão atribuível ao Connect.

## 2. Falha pré-existente (não causada pelo Connect)

`office-github.spec.ts` #3 espera `ok: 11` etapas e recebe `12`. **Reproduzida no commit base `285be4c` sem nenhuma alteração** (worktree isolado, mesma configuração): o teste ficou desatualizado em relação ao ciclo do Office. Não corrigido por estar fora do escopo; o #4 depende do #3 e não executa. Ação sugerida: ajustar a contagem esperada no teste.

## 3. O que cada arquivo novo prova

| Arquivo | Cobertura |
|---|---|
| `connect-unit` | Escopos (legado sem ganho de poder, nada destrutivo concedível, só `captura` livre); catálogo (consistência, evidência existente, validador reprova catálogo desonesto, gate); ZIP (CRC, `unzip -t`, python, caminho seguro, repetidos); Obsidian (frontmatter, tags, título hostil, conteúdo da web neutralizado, nomes, URI); eventos (ouvinte com erro não derruba; sem `user_id`); paginação e erro padronizado |
| `connect` | 1 envelope/cabeçalhos/token na URL · 2 escopos e exportação separada · 3 plano Pro a cada chamada e rebaixamento · 4 criação idempotente, origem, tags, entrada inválida · 5 captura universal · 6 paginação completa sem repetir, filtros, campos internos ausentes · 7 PATCH aditivo, 409 sem vazamento · 8 isolamento entre contas (inclui ZIP) · 9 busca/categorias/tags · 10 importação · 11 exportação Obsidian com conteúdo hostil · 12 catálogo honesto · 13 OpenAPI coerente, sem `DELETE`, sem webhooks/MCP, token não exclui · 14 captura legada intacta · 15 429 na exportação e revogação imediata |
| `connect-ui` | Catálogo honesto na tela, 6 permissões (padrão só `links:write`), nada destrutivo oferecido, token gerado pela tela funciona na API e não exporta, confirmação ao conceder exportação (cancelar não gera), botão inativo sem permissão, 3 larguras sem rolagem horizontal |
| `connect-closed` | Gate fechado: 503 padronizado, escopos novos recusados, captura legada e app intactos |

## 4. Defeitos encontrados e corrigidos durante os testes

| # | Defeito | Correção |
|---|---|---|
| 1 | `source_ref` gravado mas não devolvido (coluna fora de `LIST_COLS`) | `i.source_ref` acrescentado à seleção (aditivo) |
| 2 | Tags enviadas pela API eram **substituídas** pela análise em segundo plano | `details.declared_tags` (só canal `api`) mesclado em `pipeline.ts` |
| 3 | Exportação de nota única contava no limite de 5/h | Passou à classe de leitura; limite de exportação em massa configurável (`LB_CONNECT_EXPORT_PER_HOUR`) |
| 4 | Com Connect desligado, a API de tokens aceitaria escopos novos | Recusa com 400 enquanto `rest-api-v1` não estiver ligada |
| 5 | Teste de captura assumia 400 para texto sem endereço | Contrato real: registro incompleto; teste ajustado (não o código) |
| 6 | Bookmarklet constava como disponível sem teste | Retirado do catálogo |

Falhas de ambiente (não do código): `access` e `office` exigem `APP_SECRET`; `office-github` exige fixtures reiniciados entre rodadas.

## 5. Evidência de segurança

Exportação com resumo hostil (`<script>`, imagem remota, `dataviewjs`, `<% %>`, `[[wikilink]]`, `obsidian://`) → corpo da nota sem nenhum deles; ZIP validado por `unzip -t`; conta B exporta e recebe só os próprios itens; token `captura` não lê; `DELETE` inexistente na v1 e 403 em `/api/items/{id}`, com o item preservado.

## 6. Não testado (limites)

- URI `obsidian://new…` e abertura do ZIP **num Obsidian real**.
- Compartilhar no Android e atalho do iPhone **em aparelhos reais**.
- Carga e concorrência; comportamento no Netlify/Neon (testado só em Postgres local).
- Sem CI: as suítes rodam manualmente (`docs/TESTES.md`).
- Expiração de token e log persistido: **inexistentes** (exigem migração).

## 7. Reproduzir

Ver `DEVELOPER_GUIDE.md` §7 e `docs/TESTES.md`. Ambientes usados: `ALLOW_SIGNUP=false` (`share`, `access`, `plans`, `office*`, `connect*`), `true` (`assistant`, `signup`, `extension`); `FREE_MAX_ITEMS=5 FREE_RICH_QUOTA=1` (`plans`); `APP_SECRET`, `CRON_SECRET`, `OWNER_EMAIL` (`office*`, `access`); fixtures na porta 4010 (`e2e`, `signup`, `office-github`, `extension`).
