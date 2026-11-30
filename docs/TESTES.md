# Testes

## Ponta a ponta (Playwright)

Build de produção + PostgreSQL real + servidor de fixtures (páginas, PDF, API do GitHub simulada, IA compatível com OpenAI simulada).

```bash
createdb linkbase_test
node tests/fixtures/server.mjs &                      # porta 4010
DATABASE_URL=postgres://…/linkbase_test LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true \
  GITHUB_API_BASE=http://127.0.0.1:4010/gh npm run build && npx next start -p 3000 &
npm run test:e2e                                      # CHROME_PATH=… se necessário
```

`LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true` só existe para o leitor alcançar as fixtures locais.

`tests/access.spec.ts` deve rodar com essa variável **desligada**: o teste 7 valida o bloqueio de rede interna (SSRF), que a variável desliga. Com ela ligada, o teste 7 falha de propósito.

| # | Fluxo |
|---|---|
| 1 | Primeiro acesso, conta principal, cadastro fechado depois |
| 2 | Cadastro individual + análise em segundo plano |
| 3 | Lote de 14 links colados (mensagem do WhatsApp) com duplicado |
| 4 | Base inicial: auditoria, diferença declarada, pendentes sem URL |
| 5 | Arquivos: WhatsApp exportado, favoritos HTML, CSV |
| 6 | GitHub, PDF, redirecionamento, 404, 401, 429 diferenciados |
| 7 | Relação guia → repositório oficial; duplicidade por redirecionamento; mesclagem |
| 8 | Identificação: candidatos (domínio, biblioteca, GitHub) e validação |
| 9 | Busca contextual explicada, intenção “Docker”, Ctrl+K |
| 10 | Lista/grade/tabela, filtros, edição em lote |
| 11 | IA: provedor, teste de conexão, análise sob demanda, saída validada, histórico, embeddings, busca semântica, uso |
| 12 | Assistente com citações (com e sem IA) |
| 13 | Coleções e projetos na mesma base; sugestão → aceite → prompt de implementação |
| 14 | Prompts com versões |
| 15 | Persistência após recarregar; exportação JSON/CSV/HTML/MD; restauração |
| 16 | PWA: manifest, service worker, biblioteca offline, link salvo offline e enviado ao reconectar |
| 17 | Salvo no “iPhone” (contexto móvel) → encontrado no computador; página de compartilhamento |
| 18 | 6 resoluções × 9 telas: sem rolagem horizontal, navegação adequada, screenshots |
| 19 | Sair apaga o espelho local (itens, coleções, projetos, prompts, fila de envio e meta) |

Resultado da última execução: **19/19 aprovados**.

## API do assistente (Playwright, `tests/assistant-api.spec.ts`)

Rode num banco limpo e com `ALLOW_SIGNUP=true` (cria duas contas para testar o isolamento):

```bash
BASE_URL=http://127.0.0.1:3000 npx playwright test tests/assistant-api.spec.ts
```

11 fluxos: permissão `analise` (403 sem ela, token não se promove, token na URL recusado), criação com análise e URL preservada, duplicata, imagens (multipart/JSON, validação de conteúdo e tamanho, sem duplicar), atualização pelo ID preservando edições manuais e notas, estado completa × parcial, registro já capturado enriquecido sem cópia, isolamento entre contas, sem exclusão pelo token e ficha exibindo análise e imagens (1280 e 390 px). Documentação: `docs/API-ASSISTENTE.md`.

## Planos e limites (Playwright, `tests/plans.spec.ts`)

Requer banco novo, `ALLOW_SIGNUP=false` e `FREE_MAX_ITEMS=5` e `FREE_RICH_QUOTA=1` (reduzem os limites Grátis; padrões 300 itens e 10 capturas completas/mês). A conta criada por convite nasce no plano Grátis; o administrador é ilimitado.

6 fluxos: limites e permissões por plano (`GET /api/plan`), token de captura livre × permissão `analise` só no Pro (402), várias abas de uma vez só no Pro, captura pela extensão no Grátis: completa só dentro da cota mensal, depois salva só o link (sem `details.capture`), limite de itens em criação/lote/importação/restauração com 402 `LIMITE_PLANO` (duplicado e leitura continuam), liberação do Pro pelo administrador e rebaixamento/expiração sem apagar nada. A suíte `assistant-api` promove a 2ª conta a Pro para poder criar token `analise`.

## Monetização no plano Grátis (`tests/monetizacao.spec.ts`)

Requer banco novo, `DATABASE_URL`, `ALLOW_SIGNUP=false`, `FREE_MAX_ITEMS=5` e `TRIAL_DAYS=14` (as demais suítes rodam com `TRIAL_DAYS` desligado, que é o padrão).

6 fluxos: conta convidada nasce em teste Pro de 14 dias com o catálogo Grátis × Pro correto (admin não recebe teste); ao expirar o teste volta ao Grátis sem apagar itens, o 402 diz o que continua funcionando e aponta “Avise-me”, e a leitura segue; recusa de token `analise` no Grátis com a mesma mensagem; “Avise-me” idempotente, exige sessão, origem inválida cai em `plano`, e cancela; `admin/plan-stats` só para administrador e agregado (sem dados por conta); rebaixamento manual remove a marca de teste.

## Aviso "o Pro abriu" (`tests/pro-aviso.spec.ts`)

Requer banco novo, `ALLOW_SIGNUP=false`, o servidor de fixtures no ar e `RESEND_API_KEY=teste EMAIL_FROM="LinkBase <no-reply@exemplo.com>" RESEND_API_BASE=http://127.0.0.1:4010/resend OWNER_EMAIL=renan@exemplo.com`.

4 fluxos: só o administrador dispara (403 conta comum, 401 anônimo); sem `confirmar: true` (também com `"true"` em texto) só conta quem receberia e não envia; com confirmação sai 1 e-mail por interessado e quem não pediu não recebe; repetir não duplica, quem cancelou o aviso não recebe e um novo pedido entra na fila. Lote de 20 por chamada (limite do plano grátis do Resend).

## Cadastro aberto com verificação de e-mail (`tests/signup.spec.ts`)

Requer banco novo, o servidor de fixtures no ar (porta 4010, guarda os e-mails enviados em `/resend/outbox`) e `ALLOW_SIGNUP=true RESEND_API_KEY=teste EMAIL_FROM="LinkBase <no-reply@exemplo.com>" RESEND_API_BASE=http://127.0.0.1:4010/resend OWNER_EMAIL=renan@exemplo.com,reservado@exemplo.com`.

13 fluxos: status anuncia a verificação; cadastro não abre sessão e o login responde 403 `EMAIL_NAO_VERIFICADO`; o link confirma só com a senha do cadastro (prova que o link é de quem clicou), abre a sessão e vale uma vez; conta nova nasce Grátis e sem admin; e-mail já usado → 409, e conta pendente recebe novo link com a senha do novo cadastro (a conta guarda uma senha-isca até a confirmação: cadastro prévio de invasor não sequestra o e-mail, e o link criado por outra pessoa não confirma sem a senha dela); reenvio mantém a senha do cadastro; endereço de `OWNER_EMAIL` só se cadastra com convite emitido para ele, e convite inventado não alcança a conta pendente; reenvio responde igual para e-mail existente e inexistente; campo isca de robô não cria conta; redefinir senha por e-mail também confirma; admin vê “não verificado”; tela “Confirme seu e-mail” e link de confirmação. Sem e-mail configurado, o cadastro aberto segue entrando direto (coberto pela suíte `assistant-api`).

## Retenção de arquivos e Lixeira (`tests/retencao.spec.ts`)

Requer banco novo, `ALLOW_SIGNUP=false`, `DATABASE_URL` (o mesmo do app: o teste prova no banco que os bytes saíram de `files`), `LB_UNSAFE_ALLOW_PRIVATE_NETWORK=true` e o servidor de fixtures no ar.

9 fluxos: três origens de arquivo (anexo enviado, print da extensão, imagem da ficha); excluir só manda para a Lixeira e os bytes continuam; remoção sem `confirm: true` (ou com formato parecido) é recusada e nada sai; só sai o que está na Lixeira e só do dono; excluir definitivamente apaga o item e só os arquivos dele; arquivo ainda usado por outro item vivo é mantido; esvaziar a Lixeira preserva itens vivos; restaurar tira da Lixeira; tela: cancelar não apaga, confirmar apaga, esvaziar pede confirmação, e a página de privacidade descreve o comportamento.

## Backup sem referências quebradas (`tests/backup-arquivos.spec.ts`)

Mesmos requisitos da retenção (inclui `DATABASE_URL`). 6 fluxos: o JSON exportado não traz `file_id`, prints nem id de arquivo e informa `files_omitted`; restaurar em outra conta devolve os itens sem arquivo e sem referência pendurada (checado no banco); backup antigo com `file_id` e prints de outra conta é neutralizado; substituir na própria conta e esvaziar a Lixeira não afeta os itens restaurados; a tela de Configurações avisa o que o backup não inclui e quantas referências voltaram sem arquivo.

## Texto de privacidade (`tests/privacidade-texto.spec.ts`)

Não precisa de conta nem de banco, só do app no ar. Confere, em `/conheca` e `/privacidade`, que a frase antiga ("não contorna login, bloqueios ou páginas privadas") saiu e que o texto diz que o servidor não contorna login e que a extensão lê no navegador, inclusive páginas logadas, e envia o texto e o print ao servidor.

## Segurança (manual, servidor sem a variável de teste)

| Verificação | Resultado |
|---|---|
| 127.0.0.1, localhost, 10/8, 172.16/12, 192.168/16, 169.254.169.254, 198.18/15, 224/4, 0.0.0.0, IP decimal | Bloqueados |
| Nome DNS que resolve para 127.0.0.1 | Bloqueado na resolução |
| `javascript:`, `file:`, credenciais na URL, portas não padrão | Rejeitados |
| Origem estrangeira em POST | 403 |
| Sem sessão | 401 |
| Força bruta no login | 429 após o limite |
| Chave de API | Cifrada no banco, nunca retornada |
| Segundo usuário acessando item de outro | 404; lote afeta 0; exportação vazia |

Falha encontrada e corrigida durante os testes: comparação de faixas IPv4 com operação bit a bit com sinal deixava 169.254.x, 172.16.x e 192.168.x passarem.


## Convites e redefinição de senha (`tests/access.spec.ts`)

A página `/privacidade` é pública e precisa conter a seção da extensão (o que sai do navegador, destino, permissões, selo opcional, sem código remoto) e a promessa de não enviar marketing (teste 6). Requer banco novo e `ALLOW_SIGNUP=false`: cadastro sem convite recusado; convite de uso único, reservado a um e-mail, revogável; conta convidada nasce vazia e não administra; redefinição por link de uso único que encerra as sessões antigas; “esqueci minha senha” sem provedor de e-mail responde igual para contas existentes e inexistentes.

Também em `tests/access.spec.ts`: exclusão de conta (exige senha e confirmação, bloqueia o administrador, apaga tudo e encerra a sessão) e página `/privacidade` pública.

Teste 7 de `tests/access.spec.ts`: IA sem cota compartilhada, provedores isolados por conta, Ollama/URL local só para o administrador, URL base livre ignorada em provedores oficiais.

Teste 8 de `tests/access.spec.ts`: o limite de login vale para o IP anexado pelo proxy (último item de `X-Forwarded-For`); forjar o início da lista não burla o limite (12 tentativas, 10 × 401 e depois 429).

## Segurança — funções puras (`tests/seguranca.spec.ts`)

Não precisa de servidor nem de banco (`npx playwright test tests/seguranca.spec.ts`). Cobre `isPushEndpoint` (só serviços de push de Chrome, Edge, Firefox e Safari; recusa hosts internos, credenciais na URL, prefixo no lugar de sufixo e porta diferente de 443) e `clientIp` (IP do proxy de confiança, `TRUSTED_PROXY_HOPS`, cabeçalhos de plataforma só quando `NETLIFY`/`VERCEL` estão definidos). A rota `push/subscribe` em si não é exercitada pela suíte: exige `VAPID_*` no servidor de teste.

Teste 3 de `tests/office-closed.spec.ts`: o agendador (`/api/cron`) apaga `rate_limits` com mais de 1 dia e sessões vencidas e preserva as vigentes.


## LinkBase Office (`tests/office.spec.ts`, `tests/office-github.spec.ts`, `tests/office-closed.spec.ts`)

18 fluxos em três execuções com ambientes diferentes (tabela em `docs/OFFICE.md` → Testes).

- **Endereço reservado:** depois da conta principal, o e-mail de um administrador só se cadastra com convite emitido para ele (sem convite ou com convite sem e-mail, 403). O criador precisa ter o e-mail confirmado, senão o Office responde 404.
- **Blindagem:** sem login, com outra conta (mesmo administradora do app), com token da extensão ou com cabeçalho `Authorization`, a API responde o mesmo 404 de uma rota inexistente e a página `/office` responde 404; escrita sem `Origin` é recusada; sem `OWNER_EMAIL` o Office não existe; tentativa de outra conta fica registrada e vira alerta.
- **Segundo fator:** vetores da RFC 6238, ativação com senha, código de uso único, elevação presa à sessão, uma sessão por vez, bloqueio depois de 5 códigos errados (nem o código certo entra).
- **Tarefas:** início vazio, máquina de estados, evidência obrigatória, aprovação de nível 2 e 3, escopo travado, dependências sem ciclo, mudança de responsável.
- **Auditoria:** cadeia íntegra, sem segredo, banco recusa alteração e exclusão, adulteração detectada.
- **Agentes:** começam sem dados, coleta só de leitura com origem e período, fonte ausente não vira número, permissão por agente, GitHub conectado sem vazar o token, erro não zera o último retrato.
- **Orquestração:** disparo simultâneo gera um ciclo e nenhuma coleta repetida, tentativas com espera, etapa interrompida retomada, permissão conferida na execução, achados que abrem e fecham sozinhos, encadeamento.
- **Prestação de contas:** começa vazia; nada é gerado antes de fechar o intervalo; três disparos simultâneos geram uma reunião com 12 relatórios; completo, parcial e sem dados declarados; conteúdo só de registros (receita sem fonte não vira número); relatório não autoriza tarefa; execução manual sem duplicata e comparando com o ciclo anterior; falha na geração registrada e reprocessada; retenção; início e intervalo configuráveis.
- **Inteligência:** as doze perguntas respondem com resumo, origem em todo fato e motivo em toda lacuna; números batem com o banco; receita sem fonte não vira número; pergunta digitada casa por palavra-chave e não responde sem correspondência; agente sem ferramenta declara que não fornece dados; perguntar não grava, não coleta e não autoriza; tendência só com três coletas em pelo menos um dia.
- **Centros:** lançamento real sem evidência ou com data futura recusado; real, estimativa e hipótese separados na DRE e no caixa; anular exige motivo e o banco recusa editar ou apagar; registro sem descrição nem valor; item de roadmap só conclui com evidência ou tarefa concluída; atestado de segurança recusa endereço, IP e identificador de falha, é só de inserção, e postura crítica ou revisão vencida viram alerta que se resolve com atestado novo.
- **Isolamento:** migração do Office com falha não derruba o app nem o agendador; corrigida a causa, a execução seguinte aplica.
- **Interface:** 6 larguras × 10 telas sem rolagem horizontal.
