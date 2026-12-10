# Arquitetura

## Decisão

| Critério | Escolha | Motivo |
|---|---|---|
| Base única web/mobile | Next.js 16 + PWA | Um código, uma base, instalável em Windows/macOS/Linux/iOS/Android |
| Banco | PostgreSQL puro (driver `postgres`) | Roda em Supabase, Neon, Docker ou servidor; sem dependência de fornecedor |
| Autenticação | Própria (scrypt + sessão httpOnly) | Portável; funciona igual em Docker e Vercel |
| Busca | `tsvector` português + `simple`, `pg_trgm`, sinônimos e intenção | Funciona sem IA; semântica entra quando há embeddings |
| Semântica | Vetores `real[]` + cosseno em memória (cache por usuário) | Sem exigir `pgvector`; adequado a milhares de itens. Migrar para `pgvector` acima de ~20 mil itens |
| Fila | Tabela `jobs` + `SKIP LOCKED` | Sem Redis; reprocessamento, backoff e espera do limite do GitHub |
| IA | Camada própria multi-provedor | Fallback por prioridade, cache por hash, orçamento diário/mensal |

### Karakeep e Linkwarden

Ambos são **AGPL-3.0**. Copiar código obrigaria o LinkBase a adotar AGPL. Decisão: **nenhum código copiado**; reaproveitadas apenas ideias e bibliotecas permissivas (Readability — Apache-2.0; linkedom — ISC; undici — MIT; unpdf — MIT; d3-force — ISC).

| Ponto | Karakeep | Linkwarden | LinkBase |
|---|---|---|---|
| Foco | Salvar tudo + tags por IA | Preservação/arquivo de páginas | Entender, relacionar e reutilizar |
| Ficha por tipo (GitHub, skill, curso…) | Não | Não | Sim |
| Projetos com sugestões explicadas | Não | Não | Sim |
| Assistente com citações | Não | Não | Sim |
| Pendentes sem URL, auditoria de importação | Não | Não | Sim |

Karakeep continua útil no Open Source Hub para arquivar cópias completas de páginas; a integração pode ser feita depois pela API dele.

## Estrutura

```
src/
  app/(app)/…            páginas (todas estáticas → cacheáveis offline)
  app/api/[...path]      roteador único da API
  components/            Shell (sidebar, tab bar, Ctrl+K, adicionar), Ficha, listas
  client/                api + revalidação, IndexedDB, sincronização e fila offline
  server/
    routes.ts            endpoints, validação, autorização por usuário
    pipeline.ts          fila, análise, verificação periódica, embeddings
    fetcher.ts           leitura segura de URLs (SSRF)
    extract.ts           metadados, texto principal, PDF, dicas de instalação
    github.ts            API oficial do GitHub
    classify.ts          regras locais (tipo, categorias, preço, plataformas…)
    ai.ts                provedores, orçamento, cache, prompts
    relations.ts         duplicidades, guias↔ferramentas, alternativas, projetos
    search.ts            busca contextual explicada
    assistant.ts         RAG sobre a biblioteca
    importers.ts         texto, WhatsApp, favoritos, CSV, JSON, Markdown, base inicial
    backup.ts            exportação e restauração
db/migrations/           SQL versionado
public/                  manifest, ícones; sw.js gerado no build
```

## Modelo de dados

`items` (ficha completa, `version` para conflitos, `deleted_at` para sincronização) · `item_history` (análises anteriores preservadas) · `relations` (tipo, motivo, origem, status) · `collections`/`collection_items` · `projects`/`project_items` (finalidade, sugerida/aceita/rejeitada, motivo) · `prompts`/`prompt_versions` · `jobs` · `import_batches` (auditoria) · `ai_providers` (chave cifrada) · `ai_usage` · `ai_cache` · `conversations`/`messages` · `sync_conflicts` · `push_subscriptions` · `files` · `settings` · `sessions` · `rate_limits`.

Todas as consultas filtram por `user_id`.

## Pipeline de análise

1. **Metadados e leitura**: GitHub → API (repo, README, release, raiz, linguagens); YouTube → página + limitação de transcrição declarada; PDF → `unpdf`; HTML → OG/JSON-LD/Readability.
2. **Status do link**: disponível · redirecionado · indisponível no momento (5xx, timeout, 404 na 1ª vez) · removido (410 ou 404 repetido) · privado (401/403) · bloqueado (429, desafio anti-bot) · arquivado (GitHub) · inválido (rede interna/URL proibida).
3. **Regras locais**: tipo, até 4 categorias, tags, preço, open source, plataformas, instalação, requisitos.
4. **IA** (opcional, autorizada): resumo, finalidade, uso, campos específicos por tipo; saída validada contra a taxonomia.
5. **Preservação**: campos editados à mão nunca são sobrescritos; snapshot antes de reanalisar.
6. **Relações e projetos**: duplicata (URL, redirecionamento, título), guia de, documentação de, repositório de, alternativa gratuita, semelhante; sugestões de projeto com motivo e finalidade.
7. **Índice de busca** e **embeddings** (se configurados).

## Segurança

- **SSRF**: só http/https; sem credenciais na URL; portas 80/443/8080/8443; bloqueio de IPs privados, loopback, link-local (169.254.x — metadados de nuvem), CGNAT, multicast, IPv6 locais e IPv4 mapeado; validação no DNS (inclusive a cada redirecionamento) via `lookup` do `undici`; limite de 3 MB e 20 s.
- **Conteúdo externo**: tratado como texto; React escapa tudo; Markdown próprio sem HTML bruto; links só `http(s)`.
- **Prompt injection**: conteúdo delimitado e declarado não confiável; saída JSON validada; IA não executa ações.
- **Comandos**: comandos de instalação são exibidos, nunca executados.
- **Autenticação**: scrypt; sessão de 60 dias com token aleatório (só o hash é salvo); cookie httpOnly/SameSite=Lax/Secure; checagem de `Origin` em métodos de escrita; limite de tentativas.
- **Chaves de API**: AES-256-GCM com `APP_SECRET`; nunca retornam ao navegador.
- **Privacidade**: documentos privados por padrão; conteúdo privado só vai a IA local, salvo autorização explícita.
- **Isolamento**: toda rota filtra por `user_id` (testado com segundo usuário).

## IA e custos

Ordem: metadados → leitura → regras → semelhança → IA → cache. IA **desligada por padrão**; análise automática por IA exige um segundo interruptor; botão “Analisar com IA” por ficha. Limites: chamadas/dia, US$/mês (preço por 1M tokens informado por provedor), tokens/mês. Cache por hash do prompt. Modelos listados pela API do próprio provedor (sem nomes fixos).

## PWA e sincronização

- Service worker: pré-cache das telas e dos assets; navegação rede-primeiro com fallback; API nunca cacheada; atualização só quando o usuário toca em “Atualizar”.
- IndexedDB: espelho incremental de itens, coleções, projetos e prompts → biblioteca, busca, fichas e início funcionam offline. `GET /api/sync?since=&limit=&cursor=` pagina por cursor `(updated_at, id)` (`has_more`, `next`, `links_next`); o cliente repete até esgotar e só então avança o `since` (com 10 s de sobreposição). O cursor fica salvo (`meta.cursor`) para retomar após queda de conexão.
- Fila offline (`outbox`): novos links/notas e edições → `/api/sync/push` em lotes de até 500 operações / ~1 MB, resultados casados por `qid`. Só sai da fila o que o servidor aplicou ou guardou como conflito. Falha transitória (rede, 5xx, 429, sem resultado) fica com tentativas e espera crescente; falha permanente (4xx, limite do plano) vai para “não aplicadas” (Configurações > Sincronização) com a edição inteira. Criação é idempotente por `client_id`; edição já refletida no estado atual é aceita sem conflito; edições offline em sequência do mesmo item seguem da versão produzida pela anterior.
- Conflitos: edição com `base_version` diferente e conteúdo diferente → registrada em `sync_conflicts` (sem duplicar reenvios) → resolvida na Caixa de entrada.
- Sessão e contas: cada operação pendente carrega a conta que a criou e só é enviada quando a sessão atual (`auth/me`) é dessa conta. 401 fora de `/auth` esvazia o espelho legível mas preserva fila e conta dona. Sair tenta enviar a fila e pede confirmação se sobrar algo; a fila de outra conta é guardada até 14 dias e nunca enviada por quem entrou depois.
- Share target (Android/desktop instalado) → `/compartilhar`. iPhone: Atalhos → “Abrir URL” `https://SEU_DOMINIO/compartilhar?url=` + entrada compartilhada.
