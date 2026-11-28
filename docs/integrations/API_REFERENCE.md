# API REST v1 — Referência

Base: `https://<seu-dominio>/api/v1`. Documento OpenAPI 3.1 gerado do código: `GET /api/v1/openapi.json` (público, sem token).

**Estado: experimental e desligada por padrão.** Só responde quando o servidor tem `LB_CONNECT_ENABLED=all` (ou `rest-api-v1`). Desligada: `503` com `error.code = integration_disabled`, e os escopos abaixo não podem ser concedidos.

## Autenticação

1. No app, crie um token em *Extensão/Assistente* (ou `POST /api/ext/tokens` com sessão) escolhendo os escopos. O valor `lbx_…` aparece **uma vez**.
2. Envie em todo pedido: `Authorization: Bearer lbx_…`. Token na URL → `400`.
3. A v1 é API: exige plano **Pro/Fundador**, checado a cada chamada (Grátis → `402 plan_limit`; rebaixar corta o acesso na hora, sem apagar dados). Token só com `captura` segue livre no Grátis, mas apenas nas rotas legadas de captura.

| Escopo | Dá acesso a | Risco |
|---|---|---|
| `captura` (legado) | Rotas legadas de captura; na v1 equivale a `links:write` | baixo |
| `analise` (legado) | Gravar análises e imagens (assistente) | médio |
| `links:read` | `GET /links`, `GET /links/{id}` | médio |
| `links:write` | `POST /links`, `PATCH /links/{id}`, `POST /capture`, `POST /import` | baixo |
| `categories:read` | `GET /categories` | baixo |
| `tags:read` | `GET /tags` | baixo |
| `library:search` | `GET /search` | médio |
| `library:export` | `POST /export`, `GET /links/{id}/export` | **alto** |

Reservados e **não concedíveis**: `links:delete`, `categories:write`, `tags:write`, `webhooks:manage`, `integrations:manage`.

## Convenções

- **Resposta de sucesso:** `{ "data": …, "page"?: {…}, "meta"?: {…} }`.
- **Erro:** `{ "error": { "code", "message", "details"? }, "request_id" }`. Nunca traz pilha ou texto interno.
- **Cabeçalhos:** `x-request-id` (devolva-o ao pedir suporte), `x-linkbase-api-version: 1`.
- **Paginação:** `limit` (1–100, padrão 50) e `offset`; `page = { limit, offset, total, next_offset }` (`null` no fim).
- **Idempotência:** cabeçalho `Idempotency-Key` (ou `client_id` no corpo) em `POST /links` e `POST /capture`; vale por endereço, então reenviar um texto com vários links não duplica nenhum. Também deduplica por URL normalizada (sem rastreadores `utm_*`).
- **Origem:** campo `origin` (`[a-z0-9._-]`, até 40) é gravado em `source_ref`; `source` é `api`.
- **Concorrência:** `PATCH` aceita `base_version`; versão diferente → `409 version_conflict` com o registro atual (sem campos internos).

### Códigos de erro

| HTTP | `error.code` | Quando |
|---|---|---|
| 400 | `invalid_request` / `invalid_fields` | Entrada inválida; campo não permitido no PATCH |
| 401 | `unauthorized` | Sem token, inválido ou revogado |
| 402 | `plan_limit` | Plano sem direito de API ou limite de itens |
| 403 | `forbidden` | Token sem o escopo (`details.required_scope`) |
| 404 | `not_found` | Não existe **ou é de outra conta** |
| 409 | `version_conflict` | `base_version` desatualizada |
| 429 | `rate_limited` | Limite por conta e classe de rota |
| 503 | `integration_disabled` | Connect desligado no servidor |

### Limites (por conta)

| Classe | Rotas | Limite |
|---|---|---|
| leitura | GET | 300 / min |
| escrita | POST/PATCH | 60 / min |
| exportação | `POST /export` | 5 / hora (`LB_CONNECT_EXPORT_PER_HOUR`) |

## Rotas

### Links

| Método e caminho | Escopo | Descrição |
|---|---|---|
| `GET /links` | `links:read` | Filtros: `category`, `type`, `status`, `favorite=true`, `from`, `to` (AAAA-MM-DD), `collection`; `sort` = `recent`\|`oldest`\|`title`\|`updated`\|`priority` |
| `POST /links` | `links:write` | Corpo: `url` (obrigatório), `title`, `note`, `tags[≤20]`, `collection_id`, `origin`, `received_at`. `201` novo, `200` já existia (`data.duplicate: true`) |
| `GET /links/{id}` | `links:read` | Ficha completa (inclui resumo, usos, anotações) |
| `PATCH /links/{id}` | `links:write` | **Só acrescenta:** `add_tags[]`, `categories[≤4]` (slugs de `/categories`), `favorite`, `personal_status`, `append_note`, `base_version`. Qualquer outro campo → `400 invalid_fields`. Não apaga nem sobrescreve texto |

Não existe `DELETE`. Excluir só pelo app, com sessão.

### Biblioteca

| Método e caminho | Escopo | Descrição |
|---|---|---|
| `GET /categories` | `categories:read` | Taxonomia com `count` da sua biblioteca |
| `GET /tags?limit=` | `tags:read` | Até 500, da mais usada para a menos |
| `GET /search?q=&limit=&semantic=` | `library:search` | Busca textual **explicada** (`reasons`, `snippet`, `score`), sem IA e sem custo. `semantic=true` usa a chave de IA do próprio usuário, se houver. `meta.semantic` informa se foi usada |

### Captura e importação

| Método e caminho | Escopo | Descrição |
|---|---|---|
| `POST /capture` | `links:write` | Entrada universal: `url` **ou** `text` com vários endereços. Resposta: `saved`, `duplicates`, `invalid[]`, `blocked[]`, `item`, `message`. Texto sem endereço fica como registro *incompleto* (aguardando identificação) |
| `POST /import` | `links:write` | `text` (até 2 MB) + `format` (`markdown`\|`csv`\|`json`\|`favoritos`\|`text`; omitido = detecção) + `origin` |

### Exportação (exige `library:export`)

| Método e caminho | Descrição |
|---|---|
| `POST /export` `{ "format": "obsidian"\|"json"\|"csv"\|"md", "ids"?: [uuid ≤500], "root"?: "LinkBase" }` | `obsidian` → ZIP com `Pasta/Categoria/Título - nº.md`; `csv`/`md` → arquivo; `json` → `data[]`. `ids` só em `obsidian`/`json`. Máximo 5 000 registros |
| `GET /links/{id}/export?vault=` | `{ path, markdown, obsidian_uri }`. `obsidian_uri` é `null` se a nota for grande demais para uma URI |

Cada nota do Obsidian tem frontmatter YAML (`title`, `source`, `linkbase_id`, `category`, `tags`, datas) e **conteúdo neutralizado** (ver `SECURITY_MODEL.md`).

### Integrações

| Método e caminho | Descrição |
|---|---|
| `GET /integrations` | Catálogo com o **estado real**: `disponivel`, `experimental`, `em_desenvolvimento`, `planejada`; `enabled`; `state` (`ativa`, `desativada`, `nao_implementada`); limitações conhecidas |
| `GET /integrations/{id}/status` | Estado de uma; para a API v1 inclui `active_tokens` da conta |
| `GET /openapi.json` | Público |

### Interno (não faz parte da v1)

`GET /api/connect/catalog` — só sessão do navegador; alimenta a tela Configurações › API e automações. Responde mesmo com a v1 desligada (`api_enabled: false`).

## Exemplos

```bash
# salvar (idempotente)
curl -X POST $BASE/api/v1/links \
  -H "Authorization: Bearer $LBX" -H "Content-Type: application/json" -H "Idempotency-Key: run-42" \
  -d '{"url":"https://exemplo.com/guia","tags":["pesquisa"],"origin":"n8n"}'

# buscar
curl -G $BASE/api/v1/search -H "Authorization: Bearer $LBX" --data-urlencode "q=roteadores"

# exportar para o Obsidian
curl -X POST $BASE/api/v1/export -H "Authorization: Bearer $LBX" \
  -H "Content-Type: application/json" -d '{"format":"obsidian"}' -o linkbase-obsidian.zip
unzip -t linkbase-obsidian.zip
```

## Compatibilidade

Rotas legadas (`/api/capture/share`, `/api/capture/lookup`, `/api/ext/*`, `/api/analysis/*`) **não mudaram** de caminho nem de corpo de resposta. Mudanças compatíveis na v1 (campos novos) não mudam a versão; mudança incompatível exigirá `/api/v2`.
