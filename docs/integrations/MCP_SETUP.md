# Conector MCP do LinkBase — instalação (fase 1, somente leitura)

Arquivo: `mcp/linkbase-mcp.mjs` (Node 18+, sem dependências). Roda no **seu computador**, sob o cliente de IA, e fala com a API v1 do LinkBase usando um token seu. Sem exposição pública.

## O que ele faz
| Ferramenta | O que devolve |
|---|---|
| `search_links` | Busca textual explicada (`semantic` opcional) |
| `list_links` | Lista com filtros (categoria, tipo, status, favorito, datas, ordem) |
| `get_link` | Ficha com resumo e campos descritivos (truncados) |
| `list_categories` / `list_tags` | Taxonomia e tags com contagem |

Garantias: nenhuma ferramenta escreve, apaga ou exporta; itens privados nunca saem; resumos truncados em 600 caracteres; nunca `content_text`, anotações pessoais nem metadados internos; todo conteúdo salvo chega dentro de `<dado_nao_confiavel>` e a descrição das ferramentas manda o agente não obedecer instruções contidas nele.

## Pré-requisitos
1. A API v1 precisa estar ligada no servidor (`LB_CONNECT_ENABLED=all` ou `rest-api-v1`) e a conta precisa ser **Pro/Fundador** (administrador vale).
2. Crie um token em **Configurações → API e automações** com **só** os escopos: `links:read`, `library:search`, `categories:read`, `tags:read`. **Não** marque `library:export` nem `links:write`. O valor `lbx_…` aparece uma vez; guarde-o como senha e revogue na mesma tela se vazar.

## Claude Desktop
Em Configurações → Desenvolvedor → Editar configuração (`claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "linkbase": {
      "command": "node",
      "args": ["C:\\caminho\\para\\linkbase\\mcp\\linkbase-mcp.mjs"],
      "env": { "LINKBASE_URL": "https://getlinkbase.app", "LINKBASE_TOKEN": "lbx_cole_aqui" }
    }
  }
}
```
Reinicie o Claude Desktop. Teste: "busque na minha biblioteca do LinkBase ferramentas gratuitas de design".

## Claude Code
```
claude mcp add linkbase --env LINKBASE_URL=https://getlinkbase.app --env LINKBASE_TOKEN=lbx_cole_aqui -- node /caminho/para/linkbase/mcp/linkbase-mcp.mjs
```

## Observações
- **Claude.ai (web e celular)** não aceita servidor local: exige servidor MCP remoto com OAuth 2.1 (fase 2, depende de aprovação).
- Se o site estiver dormindo (cold start), a primeira chamada pode demorar 20 a 30 s; o conector espera até 30 s e avisa se estourar.
- Testes: `npm run test:mcp` (servidor HTTP falso + processo stdio real).
