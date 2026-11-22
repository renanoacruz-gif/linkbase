# LinkBase Office

Módulo administrativo em `/office`, separado da experiência dos usuários. Só o administrador (`OWNER_EMAIL`) entra, e só depois do segundo fator. Estado: **Fases 2 (fundação), 3 (agentes e dados reais) e 4 (orquestração) na branch `feat/office`**. Diagnóstico e plano das 7 fases: documento `linkbase-office-diagnostico-v1` do projeto.

## O que a Fase 2 entrega

| Parte | Onde | O que faz |
|---|---|---|
| Schema `office` | `db/migrations/010_office.sql` | Tabelas próprias; nada é gravado nas tabelas dos usuários |
| Segundo fator | `src/server/totp.ts`, `office.mfa`, `office.elevations` | TOTP (RFC 6238) com `node:crypto`; segredo cifrado com `APP_SECRET`; cada código vale uma vez |
| Departamentos | `office.departments` | 12 salas com agente, missão, responsabilidades, indicadores, limites e fontes |
| Tarefas | `office.tasks`, `task_deps`, `task_evidence` | Máquina de estados, níveis de autonomia, dependências, evidências |
| Registro de atividades | `office.audit_log` | Só inserção, hash encadeado, verificável em Arquivo → Verificar integridade |
| Interface | `src/app/office/` | Recepção, Mesa do CEO, Departamentos, Centro de Operações, Arquivo |
| API | `src/server/office.ts` | Rotas `office/*`, registradas em `routes.ts` |

Sem dependência nova. A página não entra no modo offline nem no IndexedDB.

## Agentes e coletas (Fase 3)

Cada agente é uma lista fechada de ferramentas só de leitura (`src/server/office-tools.ts`). Não há modelo de linguagem: custo zero de tokens e nenhum número inventado. As ferramentas devolvem só contagens e tamanhos; nenhuma lê título, endereço, texto, anotação ou conversa de usuário.

| Sala | Ferramenta | Fonte |
|---|---|---|
| Diretoria | `banco.contas`, `office.decisoes` | Banco (contagens em `users`, `sessions`, `waitlist`) e tarefas do Office |
| Operações | `banco.saude`, `banco.fila`, `sistema.agendador` | Banco (`jobs`) e batimento gravado por `/api/cron` |
| FinOps | `banco.tamanho`, `banco.ia`, `build.deploys` | Banco e builds registrados pelo próprio servidor |
| Engenharia | `build.versao`, `banco.migracoes`, `github.repositorio` | Build, banco e API do GitHub |
| Orquestração | `office.operacao` | Tarefas e coletas do Office |

As outras sete salas não têm ferramenta ainda (2ª onda) e mostram "Execução não disponível".

Regras:
- **Permissão por agente** em `office.agent_tools`. Só uma migração altera essa tabela; não existe rota para mudá-la. Pedido de ferramenta fora da lista devolve 403 e fica registrado como `negado`.
- **Fonte não conectada não vira número.** Sem a variável necessária, a ferramenta não roda, não grava execução e o indicador continua "Sem dados".
- **Erro não zera.** Coleta com falha grava a execução com o erro; a sala continua mostrando o último retrato válido.
- **Toda métrica** guarda origem, período de referência, momento da coleta e tipo (`real`, `estimativa`, `hipotese`), além do valor anterior para comparação.
- **Coleta manual** pelo botão "Coletar agora" (até 30 por hora) e **coleta agendada** pelo motor de ciclos (seção Orquestração).

### Fontes

| Fonte | Estado | Para conectar |
|---|---|---|
| Banco do LinkBase | Conectado | — |
| Build | Conectado quando o commit é identificado (`COMMIT_REF` na Netlify) | — |
| GitHub | Não conectado até definir as variáveis | `OFFICE_GITHUB_TOKEN`: token *fine-grained*, só este repositório, permissões de leitura em Contents, Pull requests, Issues e Metadata. `OFFICE_GITHUB_REPO`: `dono/repositório` |
| Netlify (API) | Não usada, de propósito | O token pessoal da Netlify age como o usuário e dá acesso total à conta. Versão e deploys vêm do próprio servidor |
| Cobrança, uso do produto, suporte, monitor externo, backup, auditoria de segurança | Não conectadas | Dependem de integrações que ainda não existem ou de decisão do CEO |

Limite conhecido: um deploy substituído em menos de 6 horas, sem nenhuma coleta nesse intervalo, não é contado em "Deploys no mês". Os créditos de deploy são estimativa (`OFFICE_DEPLOY_CREDITS` por deploy, padrão 15).

## Orquestração (Fase 4)

Código: `src/server/office-engine.ts`. Tabelas: `office.cycles`, `office.cycle_steps`, `office.findings` (migração 012).

**Ciclos.** A cada execução de `/api/cron` o motor grava o batimento, abre o ciclo de coleta da janela (`OFFICE_COLLECT_HOURS`, padrão 6 h) e processa as etapas, uma por agente e ferramenta, com orçamento de 8 segundos. Também dá para executar um ciclo pelo Centro de Operações → Ciclos.

| Garantia | Como |
|---|---|
| Sem ciclo duplicado | Chave única por tipo e janela (`on conflict do nothing`). No ciclo manual a janela é o minuto |
| Sem coleta repetida | Cada etapa é tomada com `for update skip locked`; dois processos nunca pegam a mesma |
| Tentativas controladas | Até 3 por etapa, com espera de 1 e 5 minutos. Esgotou: etapa `erro`, ciclo `parcial` |
| Retomada | Etapa em execução tem trava de 45 s. Trava vencida = execução interrompida, e a etapa é retomada |
| Limite de tempo | 12 s por ferramenta; o que não couber no orçamento fica pendente para a próxima execução ou para "Retomar pendentes" |
| Permissão na hora de executar | Se a ferramenta saiu da lista do agente depois de aberto o ciclo, a etapa é `negado`, o ciclo fecha `parcial` e fica registrado |
| Agendador protegido | Qualquer falha do Office dentro de `/api/cron` é capturada; a fila do LinkBase roda do mesmo jeito |

Uma etapa que falha não segura as outras: as demais concluem e a que falhou espera a nova tentativa.

**Achados do orquestrador.** A cada ciclo, coleta manual ou mudança de tarefa, o motor compara as condições abaixo com os achados abertos: abre os novos, mantém os que continuam e fecha sozinho os que deixaram de existir. Abrir e fechar ficam na trilha de auditoria e, quando há tarefa, no histórico dela. Aparecem em Recepção → Alertas.

| Achado | Condição |
|---|---|
| Tarefa atrasada | Prazo vencido em tarefa não encerrada |
| Tarefa parada | Bloqueada há mais de 72 h |
| Decisão pendente | Aguardando autorização (nível 2 ou 3) ou validação há mais de 72 h |
| Coleta com falha | Etapa esgotou as 3 tentativas no ciclo mais recente |
| Etapa barrada | Ferramenta fora da lista do agente |
| Agendador parado | Sem batimento há mais de dois intervalos |
| Inconsistência | Contas ativas ou cobradas maior que o total de contas |
| Fila | Itens com erro, ou espera maior que uma hora |
| Produção atrás | Commit em execução diferente do último do ramo principal (só com GitHub conectado) |

**Encadeamento.** Centro de Operações → Novo encadeamento cria de 2 a 8 tarefas, uma por sala, cada uma dependendo da anterior. Quando uma conclui, a seguinte recebe o registro "Liberada" no histórico.

## O que ainda não existe

Relatórios por departamento, ciclo de prestação de contas de 72 h, reunião de diretoria (Fase 5) e inteligência executiva (Fase 6). Lançamentos financeiros, roadmap de desenvolvimento e sala de segurança com status atestado (2ª onda). O Office não envia aviso por e-mail nem push: os achados aparecem quando você abre a Recepção.

## Acesso

1. Sessão do app (cookie). Token da extensão não alcança o Office.
2. Administrador (`requireAdmin`). Conta comum recebe 403.
3. Sessão elevada: código TOTP válido cria uma elevação presa àquela sessão por `OFFICE_SESSION_MIN` minutos (padrão 30). Outra sessão do mesmo administrador não herda.

Primeira entrada: confirmar a senha, cadastrar a chave no aplicativo autenticador (inserção manual ou link `otpauth://`) e confirmar um código. A chave é exibida uma única vez.

**Perdeu o aparelho.** Não há redefinição pela interface, de propósito. Com acesso ao banco: `delete from office.mfa where user_id = '<id do administrador>';` e refazer a ativação. É uma alteração no banco de produção (nível 3).

## Tarefas

Fluxo: `backlog → planejada → autorizada → em_execucao → em_validacao → concluida`. Desvios: `bloqueada` (volta só ao estado anterior), `falha` (replanejar ou cancelar), `cancelada`.

| Regra | Efeito |
|---|---|
| Nível 1 | Autoriza sem aprovação |
| Nível 2 | Autorizar exige um código TOTP novo, mesmo com o Office aberto |
| Nível 3 | Código novo e digitação do identificador da tarefa |
| Rejeitar (nível 2 ou 3) | Volta ao backlog, com motivo obrigatório |
| Bloquear, falhar, cancelar | Motivo obrigatório |
| Iniciar execução | Todas as dependências concluídas |
| Concluir | Ao menos uma evidência do tipo link ou registro; nota sozinha não comprova |
| Depois de autorizada | Título, descrição, objetivo, nível, departamento e dependências ficam travados |
| Encerrada | Nada muda; tarefa não é excluída |
| Mudar de departamento | Gera registro próprio (`tarefa.responsavel`) |

Autorizar no Office **registra** a decisão. Ele não executa deploy, alteração de banco, pagamento nem auditoria de segurança: esses continuam nos canais próprios.

## Registro de atividades

Cada linha guarda data, autor, ação, alvo, resultado, evidência e o hash da linha anterior. Gatilhos no banco recusam `update`, `delete` e `truncate`. Se alguém desligar o gatilho e alterar uma linha, a verificação aponta o registro em que a cadeia quebrou. O registro não guarda senha, código nem a chave do segundo fator.

## Testes

`tests/office.spec.ts` (9 fluxos): banco novo, `ALLOW_SIGNUP=false`, sem variáveis `OFFICE_GITHUB_*`. Com `DATABASE_URL` no ambiente do teste, o fluxo 6 tenta adulterar o registro direto no banco; com `CRON_SECRET` igual ao do servidor, o fluxo 7 verifica o batimento do agendador. O fluxo 8 (orquestração) exige os dois: simula disparo simultâneo, interrupção e perda de permissão.

`tests/office-github.spec.ts` (3 fluxos; o 3º exige `DATABASE_URL` para adiantar a espera entre tentativas): banco novo, servidor de fixtures no ar e, no servidor, `OFFICE_GITHUB_TOKEN=tok-gh-teste OFFICE_GITHUB_REPO=acme/linkbase OFFICE_GITHUB_API_BASE=http://127.0.0.1:4010/office-gh`.

```bash
BASE_URL=http://127.0.0.1:3000 DATABASE_URL=postgres://…/linkbase_test CRON_SECRET=… npx playwright test tests/office.spec.ts
```
