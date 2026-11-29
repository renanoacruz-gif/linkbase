# LinkBase em Cloudflare Containers (produção)

Worker roteador + Durable Object `LinkBase` que sobe o `Dockerfile` da raiz (Next standalone) como container. Domínio: `https://getlinkbase.app`. Estado operacional atualizado: doc do projeto `linkbase-cloudflare-producao-v1`.

## Estado
- Em produção desde 29/11/2026, Workers Paid, banco Neon `linkbase-ohio`.
- Netlify segue intacta como reserva (pausada por créditos). Rollback do corte: branch Neon `pre-cutover-20261129`.

## Deploy
Normal: merge na `main` dispara o deploy (ver "Deploy automático"). Manual, do seu computador (Docker Desktop aberto, uma linha por comando no PowerShell 5.1):
```powershell
cd cloudflare
npm i
npx wrangler login
npx wrangler deploy
```
Segredos (`DATABASE_URL`, `APP_SECRET`, `CRON_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`) já estão no Worker. Para criar ou trocar um: `npx wrangler secret put NOME` e digitar o valor no pedido, nunca na linha de comando. Opcionais aceitos pelo Worker: `OWNER_EMAIL ALLOW_SIGNUP APP_URL DB_POOL_MAX VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT RESEND_API_KEY EMAIL_FROM GITHUB_TOKEN`. Variável nova: acrescentar em `Env` e `OPTIONAL` em `src/index.ts`.

## Decisões
| Item | Valor | Motivo |
|---|---|---|
| Porta | 8080 | `PORT` injetado via `envVars` |
| `INPROCESS_WORKER` | false | o container dorme (`sleepAfter` 3h); o cron chama `/api/cron` |
| Cron | `30 11,15,19,23 * * *` UTC | 08:30, 12:30, 16:30 e 20:30 BRT; também mantém o container acordado |
| `enableInternet` | true | fetch de páginas externas, Neon, web-push e Resend |
| `instance_type` | basic | medir memória/CPU antes de mudar |
| `max_instances` | 1 | app single-tenant |
| Health | `/api/health` | mesmo do HEALTHCHECK do Dockerfile |
| Domínio | custom domain `getlinkbase.app` | `workers.dev` desativado |

## Pendências de validação
- [ ] Push notification (faltam `VAPID_*`)
- [ ] Memória/CPU e custo reais após 24–48 h (painel Billing) para decidir `instance_type` e `sleepAfter`
- [ ] Arquivos ainda no Postgres; R2 é fase futura (obrigatório antes de vender Pro/Fundador)

## Rollback
Reverter o merge na `main` (o workflow publica a versão anterior) ou, em emergência, `npx wrangler rollback` na pasta `cloudflare`. Corte para a Netlify: ver branch Neon acima.

## Deploy automático (GitHub Actions)
`.github/workflows/deploy.yml` roda a cada merge na `main` (e sob demanda em Actions → deploy → Run workflow): typecheck do app e do Worker, `wrangler deploy --containers-rollout=immediate` e checagem de `https://getlinkbase.app/api/health` por até ~6 min. Mudanças só em `docs/`, `tests/` e `*.md` não disparam.

Configuração única (feita pelo dono, nunca por commit):
1. Cloudflare → My Profile → API Tokens → Create Token (Account API token), escopo só desta conta e do domínio `getlinkbase.app`. Permissões: modelo "Edit Cloudflare Workers" + Containers: Edit + Zone → Workers Routes: Edit (custom domain). Se o primeiro run falhar com erro 10000/7403/9106, falta uma permissão: acrescentar na mesma token, sem trocar o valor.
2. GitHub → Settings → Environments → `production` → Environment secrets: `CLOUDFLARE_API_TOKEN` (e `CLOUDFLARE_ACCOUNT_ID`; sem ele o workflow usa `R2_ACCOUNT_ID`, que é a mesma conta).
3. Opcional: em `production`, "Required reviewers" = você, para o deploy esperar um clique de aprovação.

Segredos e vars do app continuam no Worker. Se um deles mudar, trocar o nome da instância em `src/index.ts` (hoje `app-6`; próxima: `app-7`) no mesmo PR. Só mudança de código não exige trocar: o rollout substitui o container pela nova imagem.
