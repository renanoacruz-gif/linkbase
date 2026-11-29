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

## Deploy automático (GitHub Actions)
`.github/workflows/deploy.yml` roda a cada merge na `main` (e sob demanda em Actions → deploy → Run workflow): typecheck do app e do Worker, `wrangler deploy --containers-rollout=immediate` e checagem de `https://getlinkbase.app/api/health` por até ~6 min. Mudanças só em `docs/`, `tests/` e `*.md` não disparam.

Configuração única (feita pelo dono, nunca por commit):
1. Cloudflare → My Profile → API Tokens → Create Token (Account API token), escopo só desta conta e do domínio `getlinkbase.app`. Permissões: modelo "Edit Cloudflare Workers" + Containers: Edit + Zone → Workers Routes: Edit (custom domain). Se o primeiro run falhar com erro 10000/7403/9106, falta uma permissão: acrescentar na mesma token, sem trocar o valor.
2. GitHub → Settings → Environments → `production` → Environment secrets: `CLOUDFLARE_API_TOKEN` (e `CLOUDFLARE_ACCOUNT_ID`; sem ele o workflow usa `R2_ACCOUNT_ID`, que é a mesma conta).
3. Opcional: em `production`, "Required reviewers" = você, para o deploy esperar um clique de aprovação.

Segredos e vars do app continuam no Worker (`wrangler secret put`, digitados por você). Se um deles mudar, trocar o nome da instância em `src/index.ts` (próxima: `app-7`) no mesmo PR. Só mudança de código não exige trocar: o rollout substitui o container pela nova imagem.
Rollback: reverter o merge na `main` (o workflow publica a versão anterior) ou, em emergência, `npx wrangler rollback` na pasta `cloudflare`.
