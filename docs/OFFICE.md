# LinkBase Office

Módulo administrativo em `/office`, separado da experiência dos usuários. Só o criador entra (primeiro e-mail de `OWNER_EMAIL`), e só depois do segundo fator. Para qualquer outra pessoa o Office responde como se não existisse. Estado: **Fases 2 a 4 e blindagem publicadas em 22/11/2026. Fase 5 (prestação de contas) na branch `feat/office-fase5`**. Diagnóstico e plano das 7 fases: documento `linkbase-office-diagnostico-v1` do projeto.

## O que a Fase 2 entrega

| Parte | Onde | O que faz |
|---|---|---|
| Schema `office` | `db/office/*.sql` | Tabelas próprias; nada é gravado nas tabelas dos usuários. Migrações separadas das do app (ver Blindagem) |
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

Código: `src/server/office-engine.ts`. Tabelas: `office.cycles`, `office.cycle_steps`, `office.findings` (`db/office/012_office_orchestration.sql`).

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

## Prestação de contas (Fase 5)

Código: `src/server/office-reports.ts`. Tabelas: `office.reports`, `office.meeting_notes`, `office.settings` e colunas de período em `office.cycles` (`db/office/013_office_reports.sql`). Interface: Sala de Reuniões.

**Ciclo.** A prestação de contas é um ciclo do mesmo motor (`kind = 'prestacao'`), com uma etapa por departamento. Herda as garantias da Fase 4: um ciclo por janela mesmo com disparo simultâneo, até 3 tentativas com espera, retomada e registro de falha.

| Item | Como funciona |
|---|---|
| Intervalo e início | 72 h por padrão. O início é gravado na primeira execução do agendador depois da publicação e pode ser mudado em Sala de Reuniões → Configurar ciclo (6 a 720 h) |
| Disparo | `/api/cron` gera o relatório do intervalo que fechou. Como o agendador roda a cada 6 h, sai até 6 h depois do horário |
| Execução manual | "Gerar agora": coleta tudo, cobre do fim da reunião anterior até o momento e compara com o ciclo anterior. Dois cliques no mesmo minuto não geram duas |
| Completo, parcial, sem dados | Completo: todas as ferramentas conectadas e coletando, e todo indicador declarado com dado do período. Sem dados: departamento sem ferramenta, tarefa ou atividade. O resto é parcial |
| Quem não forneceu dados | Fica no resumo do ciclo, pelo nome |
| Reprocesso | Relatório que falhou fica pendente com o erro; "Retomar pendentes" refaz só ele |
| Histórico | Relatório gravado não é reescrito. Retenção: relatórios 24 meses; retratos de métricas e coletas 12 meses. O registro de atividades não é apagado |

**Gerar relatório não autoriza nem executa nada.** As decisões pendentes aparecem na reunião; autorizar continua pedindo o código do segundo fator na tarefa.

**Relatório de departamento.** Segue o formato padrão (cabeçalho com período, status e qualidade dos dados, e as dez seções). É montado só com registros, sem modelo de linguagem:

| Seção | De onde vem |
|---|---|
| Resumo executivo | Frase montada a partir das contagens das outras seções |
| Operações realizadas | Coletas do período por ferramenta e eventos das tarefas da sala, com data, responsável e número do registro |
| Indicadores | Retrato no fim do período comparado com o do início; indicador sem fonte aparece como "Sem dados" |
| Entregas concluídas | Tarefas concluídas no período, com a evidência. Placar: entregas, no prazo, fora do prazo, achados abertos e resolvidos; sem entrega nem achado, "sem dados para avaliação" |
| Pendências | Tarefas abertas, atraso e motivo de bloqueio ou falha |
| Riscos | Achados abertos do departamento |
| Oportunidades | Tarefas no backlog da sala |
| Plano dos próximos três dias | Tarefas em andamento ou com prazo nas próximas 72 h, por prioridade |
| Decisões para o CEO | Tarefas aguardando autorização (nível 2 ou 3) ou validação, com o objetivo como motivo |
| Fontes e evidências | Ferramentas, fonte, coletas do período e faixa de registros usada |

A sala de Segurança ganhou três indicadores tirados do próprio registro de atividades: entradas no Office, códigos recusados e tentativas de outras contas. O registro da auditoria de segurança continua isolado.

**Reunião de Diretoria.** Os 11 itens (resumo geral, entregas, evolução dos indicadores, situação financeira, custos, crescimento, problemas técnicos, segurança, pendências críticas, decisões, plano) são derivados dos 12 relatórios gravados. Cada departamento abre o relatório completo. "Perguntas e encaminhamentos" registra o que você quiser cobrar.

## Inteligência do LinkBase (Fase 6)

Tela `#inteligencia` (menu lateral; no celular, pela pergunta no topo da Recepção). Código em `src/server/office-intel.ts`. Não há migração nesta fase.

**Sem modelo de linguagem e sem custo por pergunta.** Cada resposta é montada na hora com o que já está gravado: retrato mais recente das métricas, tarefas, achados, registro de atividades, builds e relatórios. Nada é redigido, estimado ou completado.

| Pergunta | De onde vem a resposta |
|---|---|
| Como está a empresa hoje? | métricas de contas, versão, fila e banco; contagem de tarefas e alertas |
| O que aconteceu nos últimos três dias? | registro de atividades de 72 h, builds registrados, link para a última prestação de contas |
| Quais departamentos entregaram resultados? | tarefas concluídas em 72 h (com evidência) e coletas concluídas por departamento |
| Quais tarefas estão atrasadas? | tarefas abertas com prazo vencido |
| Quanto estamos gastando? | deploys e créditos estimados do mês, tamanho do banco e dos arquivos; fatura e saldo ficam indisponíveis |
| Onde podemos reduzir custos? | só o que os registros sustentam (hoje: publicações demais no mês) |
| Como está o crescimento de usuários? | contas, contas novas, acessos, lista de espera e tendência de 30 dias |
| Quais funcionalidades estão causando problemas? | fila, coletas com falha, achados técnicos e tarefas em falha |
| Qual foi a última alteração em produção? | commit e data do build em execução, última migração, builds registrados |
| O que está impedindo o crescimento? | tarefas bloqueadas, decisões paradas e atrasos; o Office não infere causas |
| Quais decisões precisam da minha aprovação? | tarefas esperando autorização ou validação |
| O que devemos priorizar nos próximos três dias? | até 10 itens: alertas críticos, decisões, atrasos, prazos em 72 h, bloqueios, demais alertas |

- **Estado da resposta:** respondida, parcial (há lacuna declarada) ou sem dados.
- **Fato:** sempre com origem e data. Estimativa vem marcada. Fato ligado a uma tarefa abre a tarefa.
- **Indisponível:** cada lacuna diz o que falta e por quê: `Não conectado` (fonte sem integração), `Sem coleta` (fonte conectada, ainda sem execução) ou `Sem fonte` (o Office não mede isso).
- **Pergunta digitada:** casada por palavras-chave com uma das doze perguntas ou com um agente. Sem correspondência, não responde nada. Limite de 300 caracteres. O texto não é gravado.
- **Perguntar a um agente:** missão, responsabilidades, ferramentas autorizadas, limites, métricas com origem, indicadores sem dados e link para o último relatório dele.
- **Tendências:** série de 30 dias por métrica. Só há tendência com três coletas ou mais em pelo menos um dia de intervalo; abaixo disso, "Sem dados para avaliação". Não há projeção.
- **Somente leitura:** `GET /api/office/intel` e `POST /api/office/intel/ask` não gravam registro, não criam tarefa, não coletam e não autorizam nada. Passam pela mesma blindagem das outras rotas.

Redação por IA não foi implementada. Se um dia for ligada, exige chave e orçamento definidos pelo CEO e passa a ter custo por pergunta.

## Centros (2ª onda)

Migração `db/office/014_office_centers.sql` (só o schema `office`). Código em `src/server/office-centers.ts`. As três telas ficam no grupo "Centros" do menu lateral; no celular, nos atalhos do fim da Recepção e na sala do departamento. Tudo o que entra aqui é registrado por você: nenhum agente escreve nestes centros.

**Centro Financeiro (`#financeiro`).** Lançamentos de receita e despesa com natureza obrigatória:

| Natureza | Regra |
|---|---|
| Real | exige evidência (nota, fatura, comprovante); não aceita data futura; é a única que entra no resultado e no fluxo de caixa |
| Estimativa | valor previsto; aparece em "Previsto e realizado" e na DRE, em coluna própria |
| Hipótese | cenário; coluna própria, nunca somada ao real |

- DRE simplificada do mês por categoria e natureza; fluxo de caixa só com valores reais até hoje (o acumulado soma os lançamentos, não é saldo bancário); previsto e realizado de 5 meses para trás a 6 para frente.
- Lançamento não é editado nem apagado: anula-se com motivo e lança-se de novo. O banco recusa qualquer outra alteração (gatilho `ledger_guard`) e recusa valor real sem evidência (restrição de tabela).
- O registro de atividades guarda tipo, natureza, categoria e mês; não guarda descrição nem valor.
- A sala Financeiro passa a ter a ferramenta `office.financeiro` (receita, despesa, resultado e recorrentes do mês, resultado acumulado; previsão do mês marcada como estimativa). Sem lançamento real, a ferramenta não devolve número.
- A Inteligência usa os lançamentos em "Quanto estamos gastando?" e "Onde podemos reduzir custos?" (maiores categorias de despesa real do mês).

**Sala de Desenvolvimento (`#roadmap`).** Quadro com funcionalidades, melhorias, bugs e dívida técnica em quatro colunas: planejadas, em desenvolvimento, concluídas e existentes (mais descartadas). Item pode ser ligado a uma tarefa do Office pelo código. Concluir exige evidência (release, commit, link) ou tarefa ligada já concluída; o banco recusa item concluído sem evidência. Mostra também as publicações registradas pelo servidor. Ferramenta `office.roadmap` na sala de Engenharia: planejados, em desenvolvimento, concluídos em 30 dias e bugs abertos.

**Centro de Segurança (`#seguranca`).** O Office não executa auditoria nem lê o registro isolado. Mostra:
- **Postura atestada por você** (adequada, atenção, crítica), com resumo executivo, contagem de achados por criticidade, data do último ciclo, próxima revisão e referência ao registro isolado. Atestado é só de inserção. Texto com endereço, rota, IP ou identificador de falha é recusado (`DETALHE_TECNICO`).
- **Acesso ao Office** em 72 horas e 30 dias, tirado do próprio registro de atividades.
- **Riscos abertos** da sala e **auditorias e ações** registradas como tarefas. Auditoria ativa entra como tarefa de nível 3: só anda com o seu código, e a execução acontece fora do Office.
- Postura crítica abre alerta crítico; atestado com mais de 30 dias ou com revisão vencida abre alerta de atenção. Novo atestado em dia fecha os dois.

## O que ainda não existe

Redação das respostas por IA e projeções automáticas. O Office não envia aviso por e-mail nem push: achados e relatórios aparecem quando você abre o Office. Oportunidades e plano dependem das tarefas que você registra; nenhum agente propõe trabalho sozinho. O Office não consulta as contas da hospedagem nem do banco: fatura, limite do plano e saldo de créditos não aparecem. Salas sem ferramenta: Marketing, Vendas, Produto, Atendimento e Dados.

## Blindagem e acesso

Todas as rotas `office/*` passam por um único portão (`gate` em `src/server/office.ts`); não há como registrar uma rota do Office sem ele.

| Camada | Regra |
|---|---|
| Quem é o criador | Só o **primeiro** e-mail de `OWNER_EMAIL`. Outros e-mails da lista administram o app, mas não entram no Office. Sem `OWNER_EMAIL`, o Office não existe para ninguém (não vale a regra da "primeira conta") |
| Conta presa | `office.mfa` aceita uma única linha: o Office fica preso à conta que ativou o segundo fator, mesmo que `OWNER_EMAIL` mude depois |
| Invisível para os outros | Sem login, com outra conta, com token da extensão ou com qualquer cabeçalho `Authorization`: a API responde o mesmo 404 de uma rota inexistente. A página `/office` é entregue pelo servidor só à sessão do criador; para os demais responde 404 |
| Segundo fator | TOTP. A entrada vale `OFFICE_SESSION_MIN` minutos (padrão 30), presa àquela sessão |
| Uma sessão por vez | Entrar numa sessão encerra a elevação de qualquer outra |
| Bloqueio por tentativas | 5 códigos errados seguidos bloqueiam por 15 minutos; 10, por 1 hora; depois, 24 horas a cada 5. Bloqueado, nem o código certo entra |
| Escrita | Exige o cabeçalho `Origin` do próprio site (o restante do app aceita a ausência dele) |
| Tentativa de outra conta | Fica no registro de atividades como `acesso.negado`, com IP e navegador (até 5 por hora por conta), e vira alerta crítico na Recepção |
| Entradas e erros de código | Registrados com IP e navegador |
| Sem cache nem indexação | Página dinâmica (`no-store`) com `noindex`; fora do modo offline e do IndexedDB |
| Isolamento do app | As migrações do Office ficam em `db/office` e são aplicadas só quando o criador abre o Office ou quando o agendador roda. Se falharem, o Office fica indisponível e o LinkBase continua funcionando |

Limites da blindagem:
- O atalho "Abrir o Office" só aparece para o criador, mas o código da interface é um arquivo estático do site: quem souber o endereço exato do arquivo consegue baixá-lo. Ele não contém dado nenhum.
- Tentativas feitas antes de o Office ser aberto pela primeira vez (ou de o agendador rodar) não são registradas: as tabelas ainda não existem.
- Quem tiver acesso de administrador à Netlify ou ao banco está acima desta blindagem. A proteção dessas contas (2FA) é a pendência A1 do protocolo de segurança.
- Não há política de conteúdo (CSP) específica para a página.

Primeira entrada: confirmar a senha, cadastrar a chave no aplicativo autenticador (inserção manual ou link `otpauth://`) e confirmar um código. A chave é exibida uma única vez.

**Perdeu o aparelho.** Não há redefinição pela interface, de propósito. Com acesso ao banco: `delete from office.mfa;` e refazer a ativação. É uma alteração no banco de produção (nível 3).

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

| Arquivo | Fluxos | Ambiente do servidor |
|---|---|---|
| `tests/office.spec.ts` | 12 | banco novo, `ALLOW_SIGNUP=false`, `OWNER_EMAIL="renan@exemplo.com,convidada-office@exemplo.com"`, `CRON_SECRET`, sem `OFFICE_GITHUB_*` |
| `tests/office-github.spec.ts` | 4 | banco novo, `OWNER_EMAIL=renan@exemplo.com`, fixtures no ar, `OFFICE_GITHUB_TOKEN=tok-gh-teste OFFICE_GITHUB_REPO=acme/linkbase OFFICE_GITHUB_API_BASE=http://127.0.0.1:4010/office-gh` |
| `tests/office-closed.spec.ts` | 2 | banco novo, **sem** `OWNER_EMAIL`, `CRON_SECRET` |

No ambiente do teste: `DATABASE_URL` (os testes simulam interrupção, perda de permissão, bloqueio e falha de migração alterando o banco de teste) e `CRON_SECRET` igual ao do servidor.

```bash
BASE_URL=http://127.0.0.1:3000 DATABASE_URL=postgres://…/linkbase_test CRON_SECRET=… npx playwright test tests/office.spec.ts
```
