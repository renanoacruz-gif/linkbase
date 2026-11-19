# Operação e manutenção

## Atualizar

```bash
git pull && docker compose up -d --build     # migrações rodam sozinhas (AUTO_MIGRATE)
```

Serverless (Netlify/Vercel): migrações aplicadas automaticamente na primeira requisição após o deploy. Usuários veem “Nova versão disponível → Atualizar”.

## Backup e restauração

| Camada | Como |
|---|---|
| Banco (Docker) | Serviço `backup` gera `./backups/linkbase-AAAA-MM-DD.sql.gz` diariamente (14 dias) |
| Banco (Supabase) | Backups diários do plano + `pg_dump` manual |
| Aplicação | Configurações → Exportar JSON (completo), CSV, HTML de favoritos, Markdown |
| Restaurar | Configurações → Restaurar backup (Mesclar ou Substituir) |
| Banco manual | `gunzip -c arquivo.sql.gz \| docker compose exec -T db psql -U linkbase linkbase` |

O JSON não inclui chaves de API nem binários de arquivos enviados.

## Rotinas automáticas

- Worker em processo (Docker): fila a cada 4 s; verificação de links a cada hora conforme o intervalo configurado (padrão 30 dias).
- Serverless: `/api/cron` (Netlify Scheduled Function, Vercel Cron ou `curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://SEU_DOMINIO/api/cron`).

## Saúde

`GET /api/health` · logs `docker compose logs -f app` · fila: `select type, status, count(*) from jobs group by 1,2;`

## Problemas comuns

| Sintoma | Causa provável | Ação |
|---|---|---|
| Itens ficam “Na fila” | Worker desligado em serverless | Abra o app (ele aciona a fila) ou configure o cron |
| “Aguardando liberação da API do GitHub” | Limite de 60 req/h | Defina `GITHUB_TOKEN` |
| Link “Inválido — rede interna bloqueada” | URL aponta para rede local | Esperado (proteção SSRF) |
| PWA não instala no celular | Sem HTTPS | Cloudflare Tunnel / Tailscale / domínio com TLS |
| Push não aparece no iPhone | iOS exige app instalado na Tela de Início | Instale e ative em Configurações → Notificações |
| Chaves de IA param de funcionar | `APP_SECRET` alterado | Restaure o segredo anterior ou cadastre as chaves de novo |
| Supabase recusa conexão | Pooler em modo transação | Use a string *Session* (5432) ou mantenha `prepare` desligado (automático para `:6543`) |
