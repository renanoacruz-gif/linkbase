# LinkBase Connect — Arquitetura

Camada de integrações do LinkBase. Princípio: **a fundação de hoje, sem pagar antecipadamente pela complexidade de amanhã**. Tudo o que é novo nasce desligado em produção (`LB_CONNECT_ENABLED`), sem migração de banco e sem infraestrutura nova.

## 1. Diagnóstico do repositório (base `285be4c`)

Legenda: **Impl.** Implementado · **Parcial** Parcialmente implementado · **Adequar** Necessita adequação · **Não** Não implementado · **Ext.** Dependência externa · **Risco** Risco identificado · **Aprov.** Necessita aprovação.

| Item | Estado | Evidência / observação |
|---|---|---|
| Stack: Next.js 16 (App Router), React 19, TypeScript, Postgres (`postgres`), Neon Free, Netlify Free | Impl. | `package.json`, `docs/ARQUITETURA.md` |
| Roteador único `/api/[...path]` → `dispatch()` (`src/server/routes.ts`), `on(método, caminho, handler, {public, token, scope})` | Impl. | Ponto único de entrada: reaproveitado |
| Padrão de módulo `registerOffice(on)` | Impl. | Reaproveitado como `registerConnect(on)` |
| Sessão (scrypt + cookie httpOnly) e CSRF por checagem de `Origin` | Impl. | `auth.ts`, `tests/access.spec.ts` |
| Tokens `lbx_…` (sha256 no banco), só no header `Authorization` (na URL → 400) | Impl. | `api_tokens`, `tests/assistant-api.spec.ts` |
| Escopos de token | Parcial | Só `captura` e `analise`; coluna `scope` é texto livre |
| Plano com direito `api_token` (Pro/Fundador) | Impl. | `plans.ts`, `tests/plans.spec.ts` |
| Captura central (`share.ts`): canais, idempotência por `client_id`, origem em `items.source`/`source_ref` | Impl. | `tests/share.spec.ts` |
| Importação (WhatsApp, favoritos HTML, CSV, JSON, MD, TXT, PDF) | Impl. | `importers.ts`, `tests/e2e.spec.ts` |
| Exportação JSON/CSV/HTML/MD | Impl. | Só por sessão do navegador; sem token |
| Exportação para Obsidian | Não | Criada nesta fase (experimental) |
| Rate limit em Postgres | Impl. | `auth.ts` `rateLimit` |
| Proteção contra SSRF no leitor de páginas | Impl. | `fetcher.ts`; verificação manual em `docs/TESTES.md` |
| Isolamento entre contas | Impl. | `tests/assistant-api.spec.ts` (404, lote 0, exportação vazia) |
| API versionada, OpenAPI, envelope de erro padronizado | Não | Criados nesta fase |
| Eventos internos | Não | Barramento em memória criado; **sem persistência** |
| Webhooks de saída | Não / Aprov. | Exigem tabela nova, entrega assíncrona e saída de rede segura |
| Servidor MCP | Não / Aprov. | Especificado em `MCP_SPECIFICATION.md`; não exposto |
| Captura por e-mail | Não / Ext. | Exige provedor de entrada, domínio e DNS |
| RSS | Não | — |
| Expiração/rotação de tokens | Não / Aprov. | Exige coluna nova (migração) |
| Log de integração persistido | Não / Aprov. | Hoje: uma linha JSON por requisição em stdout, sem dados pessoais |
| Tela “Integrações” | Não | Próximo passo de baixo risco |
| CI automatizado | Não / Risco | Testes só rodam manualmente; ver `TEST_REPORT.md` |
| Deploys de produção | Ext. / Risco | **Pausados até 30/11/2026** (créditos Netlify); 15 créditos por deploy |
| Migrações aplicadas na primeira requisição, embutidas no build | Risco | Qualquer migração entra em produção sem janela; por isso esta fase não cria nenhuma |
| Arquivos em `bytea` | Risco | Item P1 já existente: tirar antes do Pro/Fundador |
| Extensão Chrome/Edge | Parcial / Ext. | Funciona em modo desenvolvedor; Chrome Web Store pendente |
| Compartilhar (Android, PWA) | Parcial | Formato do payload testado; falta homologar em aparelhos reais |
| Atalho do iPhone | Parcial | **Não validado em iPhone real**; não é anunciado como disponível |
| Bookmarklet | Impl., sem teste automatizado | Removido do catálogo até haver evidência |
| App nativo (Capacitor) | Não | P3 existente |

## 2. Proposta × realidade

| Proposta do prompt | Real | Decisão |
|---|---|---|
| Camada de conectores com contrato comum | Já havia `share.ts` como núcleo de captura e `registerOffice` como padrão de módulo | Manifesto + registro por cima do que existe; nenhum núcleo novo |
| Gateway/API versionada | Roteador único já serve de gateway | `/api/v1/*` registrado no mesmo roteador |
| Fila de eventos / outbox | Fila `jobs` com `SKIP LOCKED` existe, mas só para análise | Barramento em memória agora; outbox só com aprovação de migração |
| Banco próprio de integrações | Não existe | Não criado: catálogo é código, estado vem de env e de `api_tokens` |
| Serviço MCP | Inexistente | Só especificação |
| Conectores de terceiros (Notion, Raindrop…) | Inexistentes | Apenas estudo de viabilidade; nenhum implementado |

## 3. Componentes reaproveitados

`on()` e `dispatch()` · `receiveShare`/`shareEntries` (captura, idempotência, origem) · `createEntries` · `patchItem` (versão otimista, 409) · `listItems`/busca · `detectAndParse` (importação) · `rateLimit` · `ApiError` · `plans.ts` · `api_tokens` · fixtures e padrão de teste Playwright.

## 4. Camadas do Connect (`src/server/connect/`)

```
Cliente (n8n, script, Obsidian…)  ──Bearer lbx_…──▶  /api/v1/*
        │
dispatcher (routes.ts): token → plano (Pro?) → escopo → rota          ← já existia, generalizado
        │
v1.ts  OPS ─┬─▶ rotas (registerV1)   gate (LB_CONNECT_ENABLED) → rate limit → escopo → handler
            └─▶ openapi.ts (mesma tabela: documentação não diverge do código)
        │
reuso:  share.ts · items.ts · search.ts · importers.ts       adapters: obsidian.ts (+ zip.ts)
        │
events.ts  (barramento em memória, sem persistência)
```

| Módulo | Função |
|---|---|
| `contracts.ts` | Tipos: `IntegrationManifest`, `InboundAdapter`, `OutboundAdapter`, `ConnectEvent`, `EVENT_TYPES` |
| `scopes.ts` | Escopos concedíveis × reservados, implicações legadas, `needsPaidApi` |
| `registry.ts` | Catálogo (fonte da verdade do que existe), `isEnabled`, `validateCatalog` |
| `v1.ts` | Tabela `OPS`: método, caminho, escopo, limite, corpo, handler |
| `openapi.ts` | OpenAPI 3.1 gerado de `OPS` |
| `views.ts` | Visão pública do link (sem campos internos), paginação, corpo de erro |
| `obsidian.ts`, `zip.ts` | Exportação Markdown/YAML, URI do Obsidian, ZIP sem dependências |
| `events.ts` | `emit`/`onEvent`; ouvinte com erro não derruba quem emite |

## 5. Decisões arquiteturais

| # | Decisão | Motivo | Consequência |
|---|---|---|---|
| D1 | **Sem migração** nesta fase | Migrações rodam na 1ª requisição, em produção, com deploy pausado | Sem expiração de token, sem outbox, sem log persistido; ficam como pendências com aprovação |
| D2 | **Desligado por padrão** (`LB_CONNECT_ENABLED`, vazio = nada novo responde) | Nada novo sem aprovação; mesmo o código mesclado fica inerte | Com ele vazio, v1 responde 503 e os escopos novos não são concedíveis |
| D3 | Escopos granulares; `captura` e `analise` mantêm o alcance de hoje (`captura` ⇒ `links:write`) | Compatibilidade sem ampliar poder | Tokens e extensão atuais seguem iguais |
| D4 | Permissões de API são do plano Pro, **checadas a cada chamada** | Rebaixamento corta o acesso na hora, sem apagar dados | Extensão (`captura`) segue livre no Grátis |
| D5 | **Nada destrutivo por token**; escopos de exclusão/webhook/admin reservados e não concedíveis | Princípio do menor privilégio | Excluir só pela sessão do dono |
| D6 | Exportação exige `library:export`, concedida à parte, com limite por hora | Maior risco de vazamento de toda a API | Padrão 5/h por conta (`LB_CONNECT_EXPORT_PER_HOUR`) |
| D7 | `OPS` gera rotas e OpenAPI | Evitar divergência entre documentação e código | Teste confere que o documento bate com as rotas |
| D8 | Envelope de erro único em `/api/v1` (`error.code`, `message`, `request_id`) com `x-request-id`; legado intacto | Clientes previsíveis; não quebrar a extensão | Dispatcher só muda o formato para `v1/*` |
| D9 | Catálogo honesto: “disponível” exige evidência de teste existente; “planejada” não pode ter evidência | Não apresentar como pronto o que não funciona | `validateCatalog` roda no teste |
| D10 | Conteúdo salvo é **dado não confiável** (injeção indireta) | Páginas e notas vêm da web | Exportação neutraliza HTML, imagem remota, Dataview, Templater, wikilinks e `obsidian://` |
| D11 | Só ramo no remoto, **sem PR e sem merge** | Preview de PR pode tocar o banco de produção | Integração à `main` depende da aprovação do Renan |
| D12 | Exportação ≠ sincronização | Sync bidirecional exige resolução de conflito e estado | Obsidian nível 1 é só saída |

## 6. Limites desta fase

Sem webhooks, MCP, e-mail, RSS, UI de integrações, expiração de token, log persistido ou CI. Obsidian: **URI não testada em um Obsidian real**; ZIP verificado com `unzip -t`. Compartilhar Android e iPhone seguem sem homologação em aparelho.
