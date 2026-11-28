# Guia do desenvolvedor — LinkBase Connect

## 1. Rodar localmente

```bash
createdb linkbase_dev
cp .env.example .env.local          # DATABASE_URL, APP_SECRET (≥16 caracteres), ALLOW_SIGNUP
LB_CONNECT_ENABLED=all npm run dev  # liga a v1 e a exportação Obsidian; vazio = tudo desligado
```

| Variável | Efeito |
|---|---|
| `LB_CONNECT_ENABLED` | Lista de ids (`rest-api-v1,obsidian-export`) ou `all`. Vazio = nenhuma integração nova responde |
| `LB_CONNECT_EXPORT_PER_HOUR` | Limite de exportações em massa por conta (padrão 5; 1–1000) |

## 2. Primeira chamada

1. Conta no plano Pro. No app (ou `POST /api/ext/tokens`, com sessão): `{ "name": "n8n", "scopes": ["links:read","links:write"] }`. Guarde o `lbx_…` (aparece uma vez).
2. `curl -H "Authorization: Bearer $LBX" $BASE/api/v1/links?limit=5`
3. `GET $BASE/api/v1/openapi.json` para gerar cliente.

Use o **menor conjunto de escopos** que a automação precisa. Não conceda `library:export` a quem só salva links.

## 3. Estrutura

```
src/components/ConnectPanel.tsx   # tela API e automações (Configurações)
src/server/connect/
  contracts.ts  scopes.ts  registry.ts  events.ts  views.ts
  v1.ts         openapi.ts  obsidian.ts  zip.ts    index.ts
tests/connect-unit.spec.ts  connect.spec.ts  connect-closed.spec.ts  connect-ui.spec.ts
```

`registerConnect(on)` é chamado em `routes.ts` logo após `registerOffice(on)`.

## 4. Adicionar uma rota à v1

1. Acrescente um objeto em `OPS` (`v1.ts`): `method`, `path`, `id` (único), `summary`, `tag`, `scope` (ou `null` para qualquer token), `rate` (`read`|`write`|`export`|`none`), `query`/`body` (JSON Schema), `ok`, `handler`.
2. Use `data()`/`ApiError`; nunca devolva a linha do banco: passe por `linkView` (lista branca de campos).
3. Toda consulta filtra por `ctx.user.id`. Recurso de outra conta responde **404**, não 403.
4. Sem escopo novo? Reaproveite. Escopo novo → `scopes.ts` (`GRANTABLE_SCOPES` com `risk` e `summary`) e atualize `API_REFERENCE.md`.
5. A rota e o OpenAPI nascem da mesma entrada; não escreva documentação à mão em outro lugar.
6. Teste em `tests/connect.spec.ts`: sem token, escopo errado, outra conta, entrada inválida, caminho feliz.

## 5. Adicionar uma integração ao catálogo

1. Escreva o manifesto (`IntegrationManifest`) em `registry.ts`.
2. Regras do `validateCatalog` (rodam no teste): `disponivel` e `experimental` exigem `evidence`; `disponivel` não pode ser `gated` nem declarar limitação de homologação pendente (“não foi validado/testado”, “falta homologar”); `planejada` e `em_desenvolvimento` não podem alegar evidência; ids únicos no formato `[a-z0-9-]`. Toda `evidence` aponta para um arquivo de teste **existente** (outro teste confere).
3. Integração nova entra `gated: true`. Ela só responde se o id estiver em `LB_CONNECT_ENABLED`.
4. Preencha `limitations` com o que **não** foi provado (aparelho real, app real, etc.).

## 6. Eventos

`emit(tipo, userId, dados)` publica no barramento em memória (`events.ts`); `onEvent(fn)` assina. Tipos em `EVENT_TYPES`. Ouvinte que lança erro não derruba o emissor. **Não há persistência nem entrega externa**; webhooks dependem de migração aprovada.

## 7. Testes

```bash
npx tsc --noEmit
npx playwright test tests/connect-unit.spec.ts                       # sem servidor
# servidor ligado (banco novo, cadastro fechado)
LB_CONNECT_ENABLED=all ALLOW_SIGNUP=false LB_CONNECT_EXPORT_PER_HOUR=20 DATABASE_URL=… npx next start
LB_CONNECT_EXPORT_PER_HOUR=20 BASE_URL=http://127.0.0.1:3000 npx playwright test tests/connect.spec.ts
# tela (Connect ligado, banco novo)
BASE_URL=http://127.0.0.1:3000 npx playwright test tests/connect-ui.spec.ts
# servidor desligado (padrão de produção): sem LB_CONNECT_ENABLED
BASE_URL=http://127.0.0.1:3000 npx playwright test tests/connect-closed.spec.ts
```

Cada arquivo exige **banco novo**. Demais suítes e variáveis: `docs/TESTES.md` e `TEST_REPORT.md` (algumas exigem `APP_SECRET`).

## 8. Regras de ouro

- Nada destrutivo por token. Nada de segredo em log, frontend, código ou documento.
- Conteúdo salvo é dado não confiável; neutralize antes de entregar a outro programa.
- Não anuncie como disponível o que não tem teste; não afirme compatibilidade com iPhone/Android sem aparelho real.
- Migração, exposição pública, serviço pago, DNS e publicação de conector: **só com aprovação do Renan**.
