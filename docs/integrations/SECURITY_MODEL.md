# LinkBase Connect — Modelo de segurança

Distingue **controle aplicado pelo servidor** (testado) de **metadado declarado** (informativo). Só o primeiro é garantia.

## 1. Ativos e fronteiras

| Ativo | Dono | Quem acessa |
|---|---|---|
| Biblioteca (links, notas, resumos, anotações) | Conta | Só a própria conta (sessão ou token dela) |
| Tokens `lbx_…` | Conta | Valor mostrado uma vez; no banco só o sha256 |
| Chaves de IA do usuário | Conta | Cifradas (AES-256-GCM, `APP_SECRET`); nunca retornam |
| Catálogo de integrações | Código | Qualquer token válido (somente leitura) |

Nada é compartilhado entre contas: toda consulta da v1 filtra por `user_id` do token.

## 2. Controles aplicados (com teste)

| Controle | Onde | Prova |
|---|---|---|
| Token só no header `Authorization`; na URL → 400 | dispatcher | `connect.spec` #1 |
| Escopo por rota, checado no dispatcher **e** reforçado no handler | `routes.ts`, `v1.ts` | `connect.spec` #2 |
| Permissões legadas sem ganho de poder (`captura` ⇒ só `links:write`) | `scopes.ts` | `connect-unit` |
| Plano Pro checado **a cada chamada** (rebaixou → 402 na hora) | dispatcher | `connect.spec` #3 |
| Nenhuma permissão destrutiva concedível; sem `DELETE` na v1; token não exclui nem pelas rotas do app (403) | `scopes.ts`, rotas | `connect.spec` #13 |
| Exportação exige `library:export` à parte + limite por hora por conta | `v1.ts` | `connect.spec` #2, #15 |
| Isolamento: outra conta recebe 404/lista vazia/ZIP sem os dados | handlers | `connect.spec` #8 |
| Campos internos nunca saem (`content_text`, `details`, `meta`, `user_id`, `file_id`, embeddings) | `views.ts` | `connect.spec` #6, #7 |
| Idempotência (chave e URL normalizada) | `share.ts` | `connect.spec` #4, #5, #10 |
| PATCH só acrescenta; campos fora da lista → 400; versão desatualizada → 409 sem vazar interno | `v1.ts` | `connect.spec` #7 |
| Rate limit por conta e classe (leitura 300/min, escrita 60/min, exportação 5/h) | `v1.ts` | `connect.spec` #15 |
| Revogação vale na hora | `auth.ts` | `connect.spec` #15 |
| Desligado por padrão; escopos novos não concedíveis com o gate fechado | `registry.ts`, `routes.ts` | `connect-closed.spec` |
| Catálogo não pode afirmar “disponível” sem teste existente nem esconder limitação de homologação | `validateCatalog` | `connect-unit` |
| Erros sem pilha, caminho ou SQL; `x-request-id` para suporte | `views.ts` | `connect.spec` #1 |
| Log estruturado por requisição sem dados pessoais (usuário = `sha256(id)[0..8]`, sem corpo, sem token) | `routes.ts` | revisão de código |
| ZIP: caminhos nunca saem da pasta raiz; repetidos recusados | `zip.ts` | `connect-unit` |

Herdados do app e não alterados: scrypt, CSRF por `Origin`, SSRF no leitor de páginas, limite de login.

## 3. Injeção de prompt indireta e conteúdo não confiável

O que está salvo veio da web, de e-mails encaminhados ou de notas: **é dado, nunca instrução**. Qualquer agente que leia a biblioteca (MCP, n8n com IA, Obsidian com plugins) pode ser induzido por um resumo hostil.

Mitigações já implementadas na exportação para o Obsidian (`obsidian.ts`, testadas com texto hostil):

- Neutraliza HTML (`<script>`…), imagens remotas `![](http…)` (rastreamento/exfiltração), blocos `dataview`/`dataviewjs`, sintaxe `<% %>` do Templater, wikilinks `[[…]]` e esquema `obsidian://`.
- Título hostil não quebra o frontmatter YAML; nomes de arquivo são sanitizados e sem colisão.
- A nota carrega a origem (`source`, `linkbase_id`) para o leitor saber de onde veio.

Regras para qualquer integração futura (MCP, webhooks, e-mail):
1. Conteúdo salvo entra no contexto do agente **marcado como dado não confiável**, com ferramentas de escrita separadas das de leitura.
2. Item `is_private` não é devolvido a agente por padrão.
3. Ferramenta de escrita nunca recebe permissão de exclusão; confirmação humana para ações em lote.
4. Resposta de ferramenta limitada em tamanho e sem `content_text` bruto por padrão.

## 4. Metadado declarado ≠ controle aplicado

| Declarado (informativo) | Aplicado (garantia) |
|---|---|
| `risk` em `GRANTABLE_SCOPES` | Escopo exigido em cada rota + plano + limite |
| `idempotent: true` no `OPS` | Chave no `share.ts` e índice por URL normalizada |
| `x-required-scope` no OpenAPI | Verificação no dispatcher e no handler |
| `readOnlyHint`/`destructiveHint` futuros do MCP | Escopo do token no backend (o servidor não confia no cliente) |

Um cliente MCP pode ignorar dicas; por isso a autorização nunca depende delas.

## 5. Segredos

Nenhum segredo em código, log, frontend ou documento. Tokens: só hash no banco. Variáveis: `LB_CONNECT_ENABLED`, `LB_CONNECT_EXPORT_PER_HOUR` (não sensíveis). `APP_SECRET` já existente.

## 6. Riscos residuais e aprovações

| Risco | Estado | Ação |
|---|---|---|
| Token sem expiração | Aberto | Migração (`expires_at`) — **aprovação** |
| Sem log de auditoria persistido | Aberto | Tabela de integração — **aprovação** |
| Token de exportação é de alto risco | Mitigado (escopo à parte, 5/h) | Tela que mostre o aviso ao concedê-lo |
| Obsidian URI não testada em app real | Aberto | Teste manual no Obsidian |
| Sem CI | Aberto | Pipeline mínimo (typecheck + suítes) |
| Exposição pública da v1 | Desligada | `LB_CONNECT_ENABLED` só com **aprovação** do Renan |
| Webhooks: SSRF de saída, replay, segredo por endpoint | Não implementado | Desenho HMAC + allowlist de egress — **aprovação** |
| MCP: OAuth, injeção indireta, consentimento por ferramenta | Não implementado | Ver `MCP_SPECIFICATION.md` — **aprovação** |
| Dados pessoais enviados a terceiros (Notion, Drive…) | Não implementado | Consentimento explícito e política de privacidade — **aprovação** |
