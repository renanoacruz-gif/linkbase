# LinkBase Office

Módulo administrativo em `/office`, separado da experiência dos usuários. Só o administrador (`OWNER_EMAIL`) entra, e só depois do segundo fator. Estado: **Fase 2 (fundação)**. Diagnóstico e plano das 7 fases: documento `linkbase-office-diagnostico-v1` do projeto.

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

## O que ainda não existe

Os agentes **não executam nada** na Fase 2: não há coletores, relatórios, ciclo de 72 h nem inteligência. As salas mostram "Execução não disponível" e os indicadores "Sem dados". Isso entra nas Fases 3 a 6.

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

Autorizar no Office **registra** a decisão. Na Fase 2 ele não executa deploy, alteração de banco, pagamento nem auditoria de segurança: esses continuam nos canais próprios.

## Registro de atividades

Cada linha guarda data, autor, ação, alvo, resultado, evidência e o hash da linha anterior. Gatilhos no banco recusam `update`, `delete` e `truncate`. Se alguém desligar o gatilho e alterar uma linha, a verificação aponta o registro em que a cadeia quebrou. O registro não guarda senha, código nem a chave do segundo fator.

## Testes

`tests/office.spec.ts`, 7 fluxos. Requer banco novo e `ALLOW_SIGNUP=false`; com `DATABASE_URL` no ambiente do teste, o fluxo 6 também tenta adulterar o registro direto no banco.

```bash
BASE_URL=http://127.0.0.1:3000 DATABASE_URL=postgres://…/linkbase_test npx playwright test tests/office.spec.ts
```
