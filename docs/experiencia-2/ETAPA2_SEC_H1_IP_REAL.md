# SEC-H1 — IP real do cliente atrás da Cloudflare (Etapa 2)

**Classificação: hipótese de baixa probabilidade, NÃO confirmada como vulnerabilidade.** Sem teste em produção e sem alteração de infraestrutura.

## O que o código faz
- `src/lib/client-ip.ts` → `clientIp(h, env, fallback="local")`: usa `NETLIFY`/`VERCEL` se presentes; senão a N-ésima entrada **a partir do fim** de `x-forwarded-for` (`TRUSTED_PROXY_HOPS`, padrão 1); senão `x-real-ip`; senão `"local"`.
- `cloudflare/src/index.ts`: o Worker repassa `c.fetch(req)` sem reescrever cabeçalhos ao contêiner único; `TRUSTED_PROXY_HOPS` não é repassado (padrão 1).
- Usos: rate limit de login/signup/waitlist e auditoria.

## O que a documentação da Cloudflare diz (consultada em 2026-12-10)
- Se a requisição não trouxe `X-Forwarded-For`, a Cloudflare o define como `CF-Connecting-IP`.
- Se trouxe, a Cloudflare **acrescenta** o IP de conexão como **última** entrada; entradas anteriores são forjáveis.
- Logo, com 1 salto, a última entrada = IP real do cliente. Isso coincide com `TRUSTED_PROXY_HOPS=1`. Um `X-Forwarded-For` forjado só desloca entradas anteriores, não a última.

## Análise
| Pergunta | Resultado |
|---|---|
| Cabeçalho forjado burla o rate limit? | Não pela documentação (a entrada lida é a acrescentada pela Cloudflare) |
| Todos os clientes caem em `"local"` (limite compartilhado)? | Só se nenhum `x-forwarded-for`/`x-real-ip` chegar ao app |
| O que não dá para provar daqui | (1) se a chamada Worker→contêiner (`c.fetch`) preserva os cabeçalhos de entrada; (2) o comportamento real em produção (o sandbox não alcança `getlinkbase.app`) |

## Cobertura automatizada
`tests/client-ip.spec.ts` (4 testes puros): último salto, XFF forjado, ausência de cabeçalhos → `"local"`, `x-real-ip`.

## Verificação segura recomendada (precisa do seu aval; é leitura em produção)
Um único `GET` com `X-Forwarded-For: 1.2.3.4` num endpoint de diagnóstico autenticado que devolva `clientIp` — comparar com seu IP público. Alternativa sem produção: `wrangler dev` local.

## Endurecimento opcional (altera infraestrutura → precisa de autorização)
Worker injeta cabeçalho confiável derivado de `cf-connecting-ip` (ex.: `x-lb-client-ip`, removendo qualquer valor vindo de fora) e `clientIp` passa a preferi-lo. Elimina a dependência da contagem de saltos.
