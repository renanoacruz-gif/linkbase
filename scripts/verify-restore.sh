#!/usr/bin/env bash
# Teste de restauração do backup do LinkBase (pg_dump --format=custom).
# Uso:  scripts/verify-restore.sh <arquivo.dump> <DATABASE_URL de um banco VAZIO de teste> [DATABASE_URL de origem, só leitura]
# Nunca restaura sobre banco com tabelas: aborta. Nunca imprime as URLs.
set -euo pipefail
dump="${1:?arquivo .dump}"; target="${2:?DATABASE_URL do banco vazio de teste}"; source_url="${3:-}"
[ -s "$dump" ] || { echo "ERRO: arquivo inexistente ou vazio"; exit 2; }
command -v pg_restore >/dev/null && command -v psql >/dev/null || { echo "ERRO: instale postgresql-client (mesma versão major do pg_dump, hoje 17)"; exit 2; }

q() { psql -X -At "$1" -c "$2"; }
n=$(q "$target" "select count(*) from information_schema.tables where table_schema in ('public','office')")
[ "$n" = "0" ] || { echo "ABORTADO: o banco de destino já tem $n tabelas. Use um banco novo e vazio (nunca o de produção)."; exit 3; }

echo "Restaurando..."
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$target" "$dump"

counts="select 'users', count(*) from users
 union all select 'items', count(*) from items where deleted_at is null
 union all select 'items_lixeira', count(*) from items where deleted_at is not null
 union all select 'files', count(*) from files
 union all select 'files_bytes', coalesce(sum(size),0) from files
 union all select 'collections', count(*) from collections where deleted_at is null
 union all select 'prompts', count(*) from prompts where deleted_at is null
 union all select 'ai_providers', count(*) from ai_providers
 union all select 'migracoes', count(*) from schema_migrations"
if [ "$(q "$target" "select to_regclass('office.audit_log') is not null")" = "t" ]; then
  counts="$counts
 union all select 'office_auditoria', count(*) from office.audit_log"
fi
counts="select * from ($counts) c order by 1"
echo; echo "== restaurado =="; q "$target" "$counts"
fail=0
if [ -n "$source_url" ]; then
  echo; echo "== origem (somente leitura) =="; q "$source_url" "$counts" > /tmp/lb-src.$$
  q "$target" "$counts" > /tmp/lb-dst.$$
  cat /tmp/lb-src.$$
  echo; echo "== diferenças (origem < > restaurado) =="
  if [ -n "${LB_TOLERANCIA:-}" ]; then
    # dump mais velho que a origem: diferenças são esperadas; falha só se o restaurado ficar abaixo de 95% da origem
    diff /tmp/lb-src.$$ /tmp/lb-dst.$$ || true
    for k in users items files collections prompts; do
      s=$(grep "^$k|" /tmp/lb-src.$$ | cut -d'|' -f2); d=$(grep "^$k|" /tmp/lb-dst.$$ | cut -d'|' -f2)
      if [ "${s:-0}" -gt 0 ] && [ $(( ${d:-0} * 100 )) -lt $(( s * 95 )) ]; then echo "FALHA: $k restaurado ($d) abaixo de 95% da origem ($s)"; fail=1; fi
    done
  else
    diff /tmp/lb-src.$$ /tmp/lb-dst.$$ && echo "nenhuma" || fail=1
  fi
  rm -f /tmp/lb-src.$$ /tmp/lb-dst.$$
fi
# integridade básica: nenhuma tabela vazia que deveria ter dados
[ "$(q "$target" "select count(*) from users")" -gt 0 ] || { echo "FALHA: sem usuários"; fail=1; }
[ "$(q "$target" "select count(*) from items")" -gt 0 ] || { echo "FALHA: sem itens"; fail=1; }
if [ "$fail" = 0 ]; then echo; echo "OK: restauração concluída. Apague o banco de teste."; else echo; echo "ATENÇÃO: confira as diferenças acima (itens criados depois do dump são esperados)."; exit 1; fi
