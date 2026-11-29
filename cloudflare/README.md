# LinkBase em Cloudflare Containers (POC)

Worker roteador + Durable Object `LinkBase` que sobe o `Dockerfile` da raiz (Next standalone) como container. Não altera o app.

## Status
- ✅ `npx tsc --noEmit` (Worker)
- ✅ `wrangler.jsonc` aceito pelo wrangler 4.x
- ⬜ Build da imagem, deploy e testes: NÃO validados (sandbox sem Docker Hub). Fazer no seu computador.

## Pré-requisitos
- Docker local rodando (imagem linux/amd64)
- Cloudflare Workers Paid (Containers não existe no Free)
- Branch Neon **de teste** (nunca o banco de produção)

## Deploy
```bash
cd cloudflare && npm i
npx wrangler login
npx wrangler secret put DATABASE_URL   # branch Neon de teste
npx wrangler secret put APP_SECRET     # mín. 32 chars (cifra chaves/2FA; perder = dados ilegíveis)
npx wrangler secret put CRON_SECRET
# opcionais: OWNER_EMAIL ALLOW_SIGNUP APP_URL DB_POOL_MAX VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT RESEND_API_KEY EMAIL_FROM GITHUB_TOKEN
npx wrangler deploy
```
Para novas variáveis opcionais, acrescentar em `Env` e `OPTIONAL` em `src/index.ts`.

## Decisões
| Item | Valor | Motivo |
|---|---|---|
| Porta | 8080 | `PORT` injetado via `envVars` |
| `INPROCESS_WORKER` | false | container dorme (`sleepAfter` 15m); cron de 6 h chama `/api/cron` |
| `enableInternet` | true | fetch de páginas externas, Neon, web-push |
| `instance_type` | basic | `lite` (256 MiB) provavelmente curto para Next + PDF/HTML; medir |
| `max_instances` | 1 | app single-tenant; POC |
| Health | `/api/health` | mesmo do HEALTHCHECK do Dockerfile |

## Plano de teste (checklist)
- [ ] `wrangler deploy` conclui (build amd64)
- [ ] `GET /api/health` 200 pela URL `*.workers.dev`
- [ ] Cold start após sleep: medir tempo até 1ª resposta
- [ ] Login, salvar link, leitura de URL externa, busca
- [ ] Upload/arquivos (hoje no Postgres; R2 é fase futura)
- [ ] Push notification (VAPID)
- [ ] Cron: `wrangler tail` na janela de 6 h → log `cron 200`
- [ ] Memória/CPU em uso real → decidir `instance_type`
- [ ] Custo real após 24–48 h (painel Billing)
- [ ] Origem/PWA: domínio final `app.<dominio>` antes de usuários reais (IndexedDB, extensão, Share Target dependem da origem)

## Rollback
Nada muda em produção: Netlify segue como está até o corte. Apagar: `npx wrangler delete`.
