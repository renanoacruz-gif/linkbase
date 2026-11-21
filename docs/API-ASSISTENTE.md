# API do assistente — análises e imagens

Para um assistente externo gravar, em registros da **sua conta**, a análise que ele concluiu e as imagens associadas. Base: `https://linkbaseapp.netlify.app`.

## Autenticação e permissão

- Cabeçalho `Authorization: Bearer <TOKEN>` (token `lbx_…`). **Nunca na URL** (a API devolve 400 se houver token na query string), nem em logs ou conversas.
- A permissão nova chama-se **`analise`**. Tokens antigos têm só `captura` e recebem `403` com `data.required_scope = "analise"` nas rotas abaixo.
- `analise` permite apenas: criar/enriquecer registros com análise, enviar/legendar/ordenar imagens e ler de volta o que enviou. Não permite excluir, mexer em configurações, exportar nem ler outras contas. Toda operação valida que o registro pertence ao dono do token (registro alheio responde `404`).
- Consultar o que o token pode: `GET /api/ext/me` → `{ "scopes": ["captura","analise"], … }`.

### Liberar a permissão
1. **Token existente (mesmo valor, nada a trocar no assistente):** LinkBase → Configurações → Integrações → na lista de tokens, **Permitir análises**. (API da sessão: `PATCH /api/ext/tokens/:id` `{"scopes":["captura","analise"]}`; um token não consegue se promover.)
2. **Token novo:** Configurações → Integrações → **Gerar token do assistente**. O valor aparece uma única vez; guarde-o nos segredos do assistente.
Retirar: **Retirar análises** (ou **Desconectar** para revogar tudo).

## Rotas (todas exigem `analise`)

| Método e rota | Para quê |
|---|---|
| `POST /api/analysis/items` | Cria o registro já com a análise. Se a URL já existir, devolve o ID existente (não cria outro) |
| `PATCH /api/items/:id/analysis` | Enriquece um registro existente pelo ID (mescla) |
| `GET /api/items/:id/analysis` | Lê de volta análise, estado, texto enviado, campos protegidos e imagens |
| `POST /api/items/:id/images` | Anexa uma imagem (multipart ou JSON/base64) |
| `GET /api/items/:id/images` | Lista imagens e limites |
| `GET /api/items/:id/images/:imageId` | Baixa os bytes da imagem |
| `PATCH /api/items/:id/images/:imageId` | Muda legenda, ordem, tipo ou origem |

Exclusão de imagem: só pela sessão do dono (botão na ficha); o token do assistente não exclui nada.
As rotas de captura (`/api/capture`, `/api/capture/batch`, `/api/capture/lookup`, `/api/capture/undo`) continuam como antes, com a permissão `captura`.

## Corpo da análise

```json
{
  "url": "https://…",                       // só no POST; guardada exatamente como enviada
  "on_duplicate": "return",                 // POST: "return" (padrão) | "enrich" (aplica a análise no existente)
  "submitted": { "text": "…", "tags": ["…"] },   // o que o usuário enviou junto com o link
  "analysis": {
    "title": "…", "summary": "…", "what_it_is": "…", "what_it_does": "…",
    "how_to_apply": "…", "where_applies": "…", "requirements": "…",
    "limitations": ["…"],
    "sources": [{ "url": "https://…", "title": "…", "note": "…" }],
    "tags": ["…"], "categories": ["slug"], "content_type": "guia",
    "status": "completa", "images_expected": 2
  }
}
```

No `PATCH`, `url` é opcional: se enviada, tem de ser **igual** à salva (senão `409`); a URL nunca muda.

| Campo | Onde fica | Tipo e limite |
|---|---|---|
| `title` | título | texto, 300 |
| `summary` | resumo | texto, 4000 |
| `what_it_is` | “O que é” (`details.assistant`) | texto, 4000 |
| `what_it_does` | “O que faz” | texto, 4000 |
| `how_to_apply` | “Como aplicar” (`how_to_use`) | texto, 4000 |
| `where_applies` | “Onde se aplica” (`use_cases`) | texto, 4000 |
| `requirements` | requisitos | texto, 4000 |
| `limitations` | limitações (`details.assistant`) | até 20 textos de 500 |
| `sources` | fontes consultadas (`details.assistant`) | até 20 `{url http(s), title ≤200, note ≤500}` ou só a URL |
| `tags` | tags (**só acrescenta**, minúsculas sem acento) | até 20 de 40 |
| `categories` | categorias | até 3 identificadores válidos |
| `content_type` | tipo | valor da taxonomia |
| `status` | estado declarado | `completa` \| `parcial` |
| `images_expected` | imagens que o assistente pretende anexar | 0 a 12 |
| `submitted.text` | “Enviado com o link” (`details.submitted`, guardado à parte) | texto, 20000 |
| `submitted.tags` | idem; também entram nas tags | até 20 |

Regras de merge: campo omitido ou vazio = não muda. `limitations` e `sources` enviadas **substituem** as anteriores do assistente. Nunca são tocados: `notes`, `decision`, prioridade, favorito, status pessoal, projetos, coleções. Campos que você editou à mão (`details.user_edited`) **não são sobrescritos**; vêm em `skipped_fields` com `editado_manualmente`. Cada alteração guarda um instantâneo no histórico do registro. A reanálise do servidor também respeita os campos do assistente.

## Estado: completa × parcial

O servidor **calcula** o estado; `status` é só o que o assistente declara.
- **Completa** exige: título, resumo, o que é, o que faz, como aplicar, onde se aplica, ao menos 1 fonte, e imagens recebidas ≥ `images_expected`, e não estar declarada `parcial`.
- Faltando qualquer item, fica **parcial** e a resposta lista `missing` e `reasons` (`downgraded: true` se o assistente declarou completa). Falha no envio de imagem = continua parcial.
- Estado recalculado a cada imagem enviada ou removida. A ficha mostra “Completa/Parcial”, o que falta, as limitações e as fontes. Origem: `analysis_source = "assistente"`.
- Retomar uma operação parcial é seguro: repetir o `PATCH` não muda nada (`changed:false`) e reenviar a mesma imagem não duplica.

## Imagens

- Formatos: **PNG e JPEG**. O conteúdo é verificado (assinatura, dimensões, arquivo íntegro); extensão e `Content-Type` declarados não bastam. SVG, GIF, WebP e outros: `400`.
- Limites: **3 MB** por imagem (`413`), até 12 por registro (`409`), máximo 10 000 px por lado e 50 megapixels. 200 envios/hora.
- O mesmo conteúdo (SHA-256) no mesmo registro é o mesmo anexo: devolve `200` com `duplicate:true` e atualiza só legenda/ordem/tipo informados.
- Campos: `caption` (≤300), `position` (0–1000; padrão = depois da última), `kind` (`print` \| `imagem_da_pagina` \| `diagrama` \| `outro`), `source_url` (URL http(s) de onde veio). A origem (`origin`) é `assistente`, definida pelo servidor.
- **Multipart:** campo `file` + campos de texto acima. **JSON:** `Content-Type: application/json`, `{"content_base64":"…","caption":"…"}` (base64 puro ou data URL).
- Retorno inclui `id`, `url` (bytes, com o token) e `view_url` (usada pela ficha, com a sessão).
- As imagens aparecem na ficha do registro (seção “Imagens”), com legenda, tipo e origem.

## Exemplos

Criar (201):
```bash
curl -X POST https://linkbaseapp.netlify.app/api/analysis/items \
  -H "Authorization: Bearer $LINKBASE_TOKEN" -H "Content-Type: application/json" \
  -d '{"url":"https://exemplo.com/guia?id=7&utm_source=zap","submitted":{"text":"Vi no grupo","tags":["Para Ler"]},
       "analysis":{"title":"Guia de exemplo","summary":"Resumo.","what_it_is":"Um guia.","what_it_does":"Explica X.",
       "how_to_apply":"Siga os passos.","where_applies":"Times de dados.","limitations":["Seção 3 exigia login"],
       "sources":[{"url":"https://exemplo.com/guia","title":"Página original"}],"status":"completa","images_expected":1}}'
```
```json
{"created":true,"duplicate":false,"applied":true,
 "item":{"id":"41341d24-651d-4635-bc9a-ca2c8e4f2544","seq":6,"url":"https://exemplo.com/guia?id=7&utm_source=zap"},
 "state":{"status":"parcial","declared_status":"completa","downgraded":true,"missing":["images"],"reasons":["Imagens: 0 de 1 enviadas."],"images":{"expected":1,"received":0}},
 "applied_fields":["summary","what_it_does","how_to_apply","where_applies","tags","what_it_is","limitations","sources"],
 "unchanged_fields":["title"],"skipped_fields":[],"changed":true}
```

Duplicata (200; não cria outro, não altera a análise; texto/tags enviados são acrescentados em “Enviado com o link”):
```json
{"created":false,"duplicate":true,"applied":false,"submitted_recorded":false,
 "item":{"id":"41341d24-651d-4635-bc9a-ca2c8e4f2544","seq":6,"url":"https://exemplo.com/guia?id=7&utm_source=zap"},
 "state":{"status":"parcial","missing":["images"],"images":{"expected":1,"received":0}}}
```

Imagem (201; reenvio idêntico = 200 `duplicate:true`):
```bash
curl -X POST https://linkbaseapp.netlify.app/api/items/$ID/images \
  -H "Authorization: Bearer $LINKBASE_TOKEN" -F file=@tela.png -F caption="Tela inicial" -F kind=print -F position=0
```
```json
{"duplicate":false,
 "image":{"id":"40a600c4-…","item_id":"41341d24-…","caption":"Tela inicial","position":0,"kind":"print","origin":"assistente","source_url":null,
          "mime":"image/png","bytes":664,"width":320,"height":200,"sha256":"003b6fa8…","url":"/api/items/41341d24-…/images/40a600c4-…","view_url":"/api/files/f47ea3dc-…?inline=1"},
 "state":{"status":"completa","declared_status":"completa","missing":[],"reasons":[],"downgraded":false,"images":{"expected":1,"received":1}}}
```

Enriquecer pelo ID (200):
```bash
curl -X PATCH https://linkbaseapp.netlify.app/api/items/$ID/analysis \
  -H "Authorization: Bearer $LINKBASE_TOKEN" -H "Content-Type: application/json" \
  -d '{"url":"https://exemplo.com/guia?id=7&utm_source=zap","analysis":{"requirements":"Node 20 e Git"}}'
```
```json
{"item":{"id":"41341d24-…","seq":6,"url":"https://exemplo.com/guia?id=7&utm_source=zap"},
 "state":{"status":"completa","declared_status":"completa","downgraded":false,"missing":[],"reasons":[],"images":{"expected":1,"received":1}},
 "applied_fields":["requirements"],"unchanged_fields":[],"skipped_fields":[],"changed":true}
```
Campo que você editou à mão: `"skipped_fields":[{"field":"summary","reason":"editado_manualmente"}]`. Se o título mudou: `"previous":{"title":"…"}`.

Ler de volta: `GET /api/items/$ID/analysis` devolve `item`, `analysis` (os mesmos nomes que o `PATCH` aceita), `state` (com `fields_written_by_assistant`), `protected_fields`, `submitted` e `images`. Bytes: `GET /api/items/$ID/images/$IMAGE_ID`.

## Erros

| Status | Quando | Exemplo de `error` |
|---|---|---|
| 400 | corpo/campo inválido, imagem inválida, token na URL | `Formato não aceito. Envie PNG ou JPEG (…)` · `Nunca envie o token na URL. …` |
| 401 | token ausente, inválido ou revogado | `Extensão desconectada. Conecte de novo em Configurações.` |
| 403 | token sem a permissão ou rota fora do escopo | `Este token não tem a permissão "analise". …` (`data.required_scope`) · `Este token só pode salvar e consultar páginas.` |
| 404 | registro/imagem inexistente **ou de outra conta** | `Referência não encontrada.` |
| 409 | URL diferente da salva; registro na Lixeira; limite de 12 imagens | `O endereço informado não é o do registro. …` (`data.stored_url`) |
| 413 | imagem acima de 3 MB | `Imagem acima de 3 MB. …` |
| 415 | upload sem multipart nem JSON | `Use multipart/form-data (campo file) ou application/json com content_base64.` |
| 429 | 300 gravações de análise/h ou 200 imagens/h | `Muitas solicitações. …` |

## Observações
- `link_status` continua “pendente” até a verificação periódica do servidor (a cada 6 h); isso não afeta a análise do assistente.
- O token não deve aparecer em URLs, logs, prints nem exemplos. Nos exemplos, use variável de ambiente.
