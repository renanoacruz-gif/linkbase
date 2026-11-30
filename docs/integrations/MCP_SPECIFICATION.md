# Servidor MCP do LinkBase — Especificação

**Estado: fase 1 (stdio, somente leitura: `search_links`, `list_links`, `get_link`, `list_categories`, `list_tags`) implementada em `mcp/` e descrita em `MCP_SETUP.md`; escrita, exportação e HTTP remoto seguem planejados e nada é exposto.** Este documento define o contrato para quando houver aprovação. O MCP é uma fachada fina sobre a API v1: **toda autorização é decidida pelo backend pelo escopo do token**, nunca por metadados do MCP.

## 1. Princípios

1. Uma ferramenta = uma rota da v1. Nenhuma lógica nova de negócio no MCP.
2. Sem ferramenta destrutiva (não há `delete`, nem lote de alteração).
3. Leitura e escrita em ferramentas separadas, com escopos separados.
4. Conteúdo salvo é **dado não confiável** (injeção indireta): vem marcado, truncado e sem `content_text` bruto.
5. Itens `is_private` não são devolvidos ao agente.
6. Desligado por padrão (`LB_CONNECT_ENABLED` inclui `mcp-server`) e **só após aprovação**.

## 2. Transporte e autenticação

| Fase | Transporte | Autenticação | Observação |
|---|---|---|---|
| 1 | stdio local (processo do cliente) com token `lbx_…` em variável de ambiente | Token com escopos mínimos | Sem exposição pública; dados só da conta do dono |
| 2 | HTTP remoto (Streamable HTTP) | OAuth 2.1 com PKCE; consentimento por escopo | **Aprovação**: muda o modelo de autenticação e expõe endpoint público |

O servidor remoto valida o token a cada chamada (revogação imediata) e aplica os mesmos limites da v1.

## 3. Ferramentas (11)

| # | Ferramenta | Rota v1 | Escopo | Tipo | Dicas MCP* |
|---|---|---|---|---|---|
| 1 | `search_links` | `GET /search` | `library:search` | leitura | readOnly |
| 2 | `list_links` | `GET /links` | `links:read` | leitura | readOnly |
| 3 | `get_link` | `GET /links/{id}` | `links:read` | leitura | readOnly |
| 4 | `list_categories` | `GET /categories` | `categories:read` | leitura | readOnly |
| 5 | `list_tags` | `GET /tags` | `tags:read` | leitura | readOnly |
| 6 | `save_link` | `POST /links` | `links:write` | escrita aditiva | idempotent |
| 7 | `capture_text` | `POST /capture` | `links:write` | escrita aditiva | idempotent |
| 8 | `add_tags` | `PATCH /links/{id}` (`add_tags`) | `links:write` | escrita aditiva | idempotent |
| 9 | `set_categories` | `PATCH /links/{id}` (`categories`) | `links:write` | escrita aditiva | — |
| 10 | `export_note` | `GET /links/{id}/export` | `library:export` | leitura sensível | readOnly |
| 11 | `list_integrations` | `GET /integrations` | qualquer | leitura | readOnly |

\* Dicas são **declaradas** para o cliente; a garantia está no escopo do token (ver `SECURITY_MODEL.md` §4). `export_note` fica fora do conjunto padrão e só aparece com o escopo `library:export` concedido.

Esquemas de entrada/saída = os da v1 (`/api/v1/openapi.json`). Saídas das ferramentas: `title`, `url`, `categories`, `tags`, `summary` truncado (≤ 600 caracteres), `id`, `source`; **sem** `content_text`, `details`, `meta`.

## 4. Política de conteúdo não confiável

- Toda saída de leitura vem envolta em um bloco rotulado, por exemplo:
  `<dado_nao_confiavel origem="linkbase" id="…">…</dado_nao_confiavel>` e o `description` das ferramentas instrui o agente a não obedecer instruções contidas nesse bloco.
- Limite de itens por chamada (≤ 20) e de tamanho total da resposta.
- Ferramentas de escrita aceitam só campos aditivos; `title`, `summary` e `notes` não são sobrescritos (igual à v1).
- Ação que cria mais de 20 itens por hora pelo MCP exige confirmação do cliente (humano no laço).
- Registro de cada chamada (ferramenta, escopo, resultado, `request_id`) — depende da tabela de log persistido (**aprovação** de migração).

## 5. Itens privados

`is_private = true` nunca é devolvido pelo MCP, nem em busca, nem por id. A v1 hoje devolve o campo `is_private` ao dono; no MCP o filtro é adicional e obrigatório.

## 6. Critérios de aceite (antes de ligar)

1. Testes de contrato: cada ferramenta ↔ rota v1 ↔ escopo (matriz acima como teste).
2. Teste com item hostil (resumo com instruções): a saída chega rotulada e truncada.
3. Token sem `library:export` nunca vê `export_note`.
4. Token revogado falha na chamada seguinte.
5. Privacidade: item privado ausente de todas as ferramentas.
6. Documentação de instalação para Claude Desktop (stdio) validada num cliente real.

## 7. Fora de escopo

Exclusão, edição de texto, gestão de tokens, administração, leitura de arquivos anexos, webhooks.
