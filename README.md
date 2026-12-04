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

Documentação: [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) · [`docs/OPERACAO.md`](docs/OPERACAO.md) · [`docs/USO.md`](docs/USO.md) · [`docs/STATUS.md`](docs/STATUS.md) · [`docs/TESTES.md`](docs/TESTES.md) · [`docs/integrations/`](docs/integrations/ARCHITECTURE.md) (LinkBase Connect — experimental, desligado por padrão)

## Início rápido

### A) Docker no computador (Dell / WSL 2) — recomendado para começar

```bash
cp .env.example .env          # defina APP_SECRET (64 caracteres aleatórios)
docker compose up -d --build  # app em http://localhost:3000 + Postgres + backup diário em ./backups
```

Primeiro acesso cria a conta principal (administrador). Novos cadastros só entram por **convite** gerado em Configurações → Convites e usuários (`ALLOW_SIGNUP=false`); para produto público, `ALLOW_SIGNUP=true` + e-mail configurado liga o cadastro aberto com confirmação de e-mail. Sem provedor de e-mail, a redefinição de senha é feita por link gerado pelo administrador.

Para usar no iPhone/Android fora de casa, publique com HTTPS: **Cloudflare Tunnel** (`cloudflared tunnel --url http://localhost:3000`, domínio próprio) ou **Tailscale** (`tailscale serve 3000`). PWA exige HTTPS.

### B) Nuvem gratuita: Netlify + Neon (produção atual)

1. Neon → projeto em `aws-us-east-2` (mesma região padrão das funções Netlify, `cmh`) → *connection string* **pooled** (`-pooler`).
2. Netlify → importar repositório (`netlify.toml` já define build, Node 22 e funções).
3. Variáveis: `DATABASE_URL`, `APP_SECRET`, `CRON_SECRET`, `OWNER_EMAIL`, `ALLOW_SIGNUP=false`, `INPROCESS_WORKER=false`, `DB_POOL_MAX=3`.
4. Migrações rodam sozinhas na primeira requisição (SQL embutido no build; `AUTO_MIGRATE=false` desliga).
5. `netlify/functions/cron.mjs` chama `/api/cron` a cada 6 h (fila + verificação de links). Novos links são processados pelo próprio app.
6. Plano Free: 300 créditos/mês; cada deploy de produção consome 15 → evite pushes desnecessários na `main`.

Vercel (`vercel.json`) e Supabase também funcionam com as mesmas variáveis.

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
| `ALLOW_SIGNUP` | não | `true` libera cadastro aberto (sem convite). Com `RESEND_API_KEY` + `EMAIL_FROM`, a conta nova só entra depois de confirmar o e-mail; sem e-mail configurado, entra direto (use só em instância privada) |
| `OWNER_EMAIL` | recomendado | Administrador(es) (e-mails separados por vírgula). Sem ele, o admin é a primeira conta |
| `RESEND_API_KEY`, `EMAIL_FROM` | não | Ativam os e-mails “Esqueci minha senha” e “Confirme seu e-mail” (Resend, plano gratuito). Opcional: `APP_URL` para o endereço do link e `RESEND_API_BASE` (só testes) |
| `INVITE_REMINDER_DAILY_MAX` | não | Teto de lembretes de convite da lista de espera em 24 horas (padrão `60`, deixando 40 dos 100 e-mails diários do Resend grátis para os outros e-mails). O excedente sai nas execuções seguintes do agendador |
| `SUPPORT_EMAIL` | recomendado em produção | Contato exibido em `/privacidade` (exigido na ficha da Chrome Web Store). Sem ele, a página manda o titular falar com o administrador |
| `GITHUB_TOKEN` | não | 5.000 req/h na API do GitHub (sem token: 60) |
| `CRON_SECRET` | serverless | Protege `/api/cron` |
| `INPROCESS_WORKER` | não | `true` em Docker/servidor; `false` em serverless |
| `AUTO_MIGRATE` | não | `false` para migrar só via `npm run migrate` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | não | Push (`npx web-push generate-vapid-keys`) |
| `LB_UNSAFE_ALLOW_PRIVATE_NETWORK` | **nunca em produção** | Só testes: desliga o bloqueio de rede interna |

## Scripts

`npm run dev` · `npm run build` · `npm start` · `npm run migrate` · `npm run icons` · `npm run test:e2e` (ver `docs/TESTES.md`)
