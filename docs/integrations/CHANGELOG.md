# Changelog — LinkBase Connect

Formato: [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Versão da API: `v1`.

## [Não lançado] — 2026-11-27 · ramo `feat/linkbase-connect`

Tudo abaixo está **desligado por padrão** (`LB_CONNECT_ENABLED` vazio) e **sem migração de banco**.

### Adicionado
- `src/server/connect/`: contratos, escopos, registro de integrações, eventos em memória, visões públicas, API v1, OpenAPI 3.1 gerado da mesma tabela de rotas, exportação para o Obsidian e escritor de ZIP sem dependências.
- API `/api/v1`: `links` (listar, criar, ver, atualizar de forma aditiva), `categories`, `tags`, `search`, `capture`, `import`, `export`, `links/{id}/export`, `integrations`, `integrations/{id}/status`, `openapi.json`.
- Escopos granulares: `links:read`, `links:write`, `categories:read`, `tags:read`, `library:search`, `library:export`. Reservados (não concedíveis): `links:delete`, `categories:write`, `tags:write`, `webhooks:manage`, `integrations:manage`.
- Envelope de erro padronizado, `x-request-id`, `x-linkbase-api-version`, limites por classe de rota, idempotência por `Idempotency-Key` e por URL.
- Log estruturado por requisição (sem corpo, sem token, usuário abreviado por hash).
- `LB_CONNECT_ENABLED` e `LB_CONNECT_EXPORT_PER_HOUR`.
- Testes: `connect-unit`, `connect`, `connect-closed` (39).
- Documentação em `docs/integrations/` (10 arquivos).

- Tela **API e automações** em Configurações › Integrações e celular (`ConnectPanel`): estado real de cada integração (com “o que ainda não foi comprovado”), geração de token por permissão com selo de risco, confirmação explícita para `library:export`, valor mostrado uma única vez. Rota de sessão `GET /api/connect/catalog` (responde mesmo com a v1 desligada; então a tela só informa e não oferece tokens de API).
- Testes de UI: `connect-ui` (2). Total de testes novos: 39.

### Alterado
- `ExtensionTokens`: tokens de API exibem suas permissões (`library:export` em vermelho).
- `auth.ts`: `TOKEN_SCOPES` derivam de `connect/scopes`.
- `routes.ts`: registra `registerConnect`; dispatcher aplica o envelope v1 só em `v1/*`, generaliza a checagem de plano (`needsPaidApi`) e recusa escopos novos com a v1 desligada. Rotas legadas: caminhos e respostas **sem mudança**.
- `share.ts`: aceita `tags` e `sourceRef` (origem do cliente, até 40 caracteres).
- `items.ts`: `source_ref` passa a ser selecionado em `LIST_COLS`; `details.declared_tags` gravado para o canal `api`.
- `pipeline.ts`: a análise preserva as tags declaradas pela API.

### Segurança
- Nenhuma permissão destrutiva concedível; sem `DELETE`; exportação em escopo à parte e com limite por hora.
- Conteúdo salvo tratado como não confiável na exportação (HTML, imagens remotas, Dataview, Templater, wikilinks e `obsidian://` neutralizados).

### Não incluído (decisão)
Webhooks, MCP, captura por e-mail, RSS, tela de integrações, expiração de token, log persistido, CI. Dependem de migração, exposição pública ou serviços e **aguardam aprovação** (ver `ROADMAP.md`).

### Conhecido
- `office-github.spec.ts` #3 falha também no commit base (contagem de etapas desatualizada no teste).
- URI do Obsidian, Android e iPhone sem teste em aparelho/app real.
