# Teste de restauração do backup

Backup: GitHub Actions `backup-db` (04:00 BRT) → `pg_dump --format=custom` (Postgres 17) → R2, bucket `linkbase-backups/daily/`, retenção de 30 dias.
Backup que nunca foi restaurado não vale. Repetir **todo mês** e depois de qualquer mudança de banco grande. Anote a data e o tempo gasto.

## Passo a passo (~20 min)

1. **Gerar um backup novo.** GitHub → repositório → Actions → `backup-db` → *Run workflow*. Espere ficar verde.
2. **Baixar o dump.** Cloudflare → R2 → `linkbase-backups` → `daily/` → o arquivo mais novo → Download (pelo painel; não precisa criar chave).
3. **Criar um banco vazio de teste.** Neon → projeto `linkbase-ohio` → Databases → *New database* `restore_test`. Copie a connection string **desse** banco.
4. **Ter o cliente Postgres 17** (`pg_restore` e `psql` na versão 17; versão menor recusa o arquivo). macOS: `brew install postgresql@17`. Windows: instalador do PostgreSQL 17, só *Command Line Tools*, ou WSL.
5. **Rodar** (as URLs entram sem aparecer na tela nem no histórico):
   ```bash
   read -rs RESTORE_URL; read -rs PROD_URL      # cole a de restore_test e a de produção
   scripts/verify-restore.sh ~/Downloads/linkbase-AAAA-MM-DDTHHMMZ.dump "$RESTORE_URL" "$PROD_URL"
   ```
   O script **aborta se o destino já tiver tabelas**, então não restaura sobre produção por engano. A URL de produção (3º argumento) só é lida, para comparar contagens.
6. **Critério de aceite:** `OK` no final e "diferenças: nenhuma". Com o dump gerado no passo 1, qualquer diferença é problema. Num dump antigo, itens criados depois dele são esperados.
7. **Opcional, mas é o que protege as chaves de IA:** subir o app local contra `restore_test` com o `APP_SECRET` do cofre e abrir Configurações › IA. Se houver provedor salvo, ele tem que abrir sem erro de decifragem. Sem o `APP_SECRET` original, `ai_providers.api_key_enc` fica ilegível mesmo com backup perfeito.
8. **Apagar** o banco `restore_test` e o dump baixado.

## Se a restauração de verdade for necessária
Restaurar num banco novo (não sobre o atual), conferir com o mesmo script, trocar `DATABASE_URL` do Worker (`npx wrangler secret put DATABASE_URL`) e criar instância nova do container (nome em `cloudflare/src/index.ts`), pois segredo novo só vale em container novo. O branch Neon `pre-cutover-20261129` guarda o estado de antes da migração para a Cloudflare.

## Limites conhecidos
- O dump é lógico e inclui arquivos (`files.data`, `bytea`). Com o crescimento dos arquivos, o dump e o tempo de restauração crescem; mover arquivos para o R2 muda isso.
- O backup protege contra apagão e erro humano; não substitui a cópia de segredos (`APP_SECRET`, `CRON_SECRET`, `DATABASE_URL`) num gerenciador de senhas.
