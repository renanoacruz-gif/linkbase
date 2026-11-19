# LinkBase — Meu conhecimento, organizado.

Biblioteca pessoal inteligente de links, ferramentas, guias, cursos, prompts, projetos e repositórios GitHub. PWA única para computador, tablet e celular, com backend persistente, sincronização entre dispositivos e consulta offline.

**Fluxo:** Receber → Extrair → Validar → Interpretar → Resumir → Categorizar → Relacionar → Armazenar.

| Camada | Escolha |
|---|---|
| App | Next.js 16 (App Router) + React 19 + TypeScript, CSS próprio com tokens do Prumo |
| Dados | PostgreSQL 14+ (Supabase, Neon, Docker ou servidor próprio) — FTS português + `pg_trgm` |
| Fila | Tabela `jobs` (`FOR UPDATE SKIP LOCKED`) + worker em processo ou `/api/cron` |
| Leitura de URLs | `undici` com bloqueio de rede interna, `linkedom` + Mozilla Readability, `unpdf`, API oficial do GitHub |
| IA (opcional) | OpenAI, Anthropic, Gemini, Groq, Ollama, APIs compatíveis — com cache, orçamento e fallback |
| PWA | Manifest + service worker próprio + IndexedDB + fila offline + share target |

Documentação: [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) · [`docs/OPERACAO.md`](docs/OPERACAO.md) · [`docs/USO.md`](docs/USO.md) · [`docs/STATUS.md`](docs/STATUS.md) · [`docs/TESTES.md`](docs/TESTES.md)

## Início rápido

### A) Docker no computador (Dell / WSL 2) — recomendado para começar

```bash
cp .env.example .env          # defina APP_SECRET (64 caracteres aleatórios)
docker compose up -d --build  # app em http://localhost:3000 + Postgres + backup diário em ./backups
```

Primeiro acesso cria a conta principal; novos cadastros ficam fechados (`ALLOW_SIGNUP=false`).

Para usar no iPhone/Android fora de casa, publique com HTTPS: **Cloudflare Tunnel** (`cloudflared tunnel --url http://localhost:3000`, domínio próprio) ou **Tailscale** (`tailscale serve 3000`). PWA exige HTTPS.

### B) Nuvem gratuita: Vercel + Supabase

1. Supabase → novo projeto → copie a *connection string* (modo **Session**, porta 5432).
2. Local: `DATABASE_URL=... npm run migrate`.
3. Vercel → importar repositório → variáveis: `DATABASE_URL`, `APP_SECRET`, `CRON_SECRET`, `INPROCESS_WORKER=false`, `AUTO_MIGRATE=false`.
4. `vercel.json` agenda `/api/cron` a cada 6 h (verificação de links). O processamento de novos links é disparado pelo próprio app.

### C) Desenvolvimento

```bash
npm install
cp .env.example .env.local    # DATABASE_URL local
npm run dev
```

## Variáveis de ambiente

| Variável | Obrigatória | Função |
|---|---|---|
| `DATABASE_URL` | sim | Postgres |
| `APP_SECRET` | sim | Cifra chaves de API (AES-256-GCM). Não troque depois de salvar chaves |
| `ALLOW_SIGNUP` | não | `true` libera novas contas |
| `GITHUB_TOKEN` | não | 5.000 req/h na API do GitHub (sem token: 60) |
| `CRON_SECRET` | serverless | Protege `/api/cron` |
| `INPROCESS_WORKER` | não | `true` em Docker/servidor; `false` em serverless |
| `AUTO_MIGRATE` | não | `false` para migrar só via `npm run migrate` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | não | Push (`npx web-push generate-vapid-keys`) |
| `LB_UNSAFE_ALLOW_PRIVATE_NETWORK` | **nunca em produção** | Só testes: desliga o bloqueio de rede interna |

## Scripts

`npm run dev` · `npm run build` · `npm start` · `npm run migrate` · `npm run icons` · `npm run test:e2e` (ver `docs/TESTES.md`)
