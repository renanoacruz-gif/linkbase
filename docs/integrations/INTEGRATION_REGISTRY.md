# Registro de integrações

Fonte da verdade em código: `src/server/connect/registry.ts` (também em `GET /api/v1/integrations`). Este documento é a visão por extenso. Estados: **disponível** (em produção, com teste), **experimental** (código e teste; ainda não exposto ou sem homologação em aparelho), **em desenvolvimento**, **planejada** (sem código).

## 1. Matriz de integrações

| Integração | Objetivo | Origem → destino | Mecanismo | Prioridade | Complexidade | Custo estimado | Risco | Dependências | Estado real | Critério de aceite | Próxima ação |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Extensão Chrome/Edge | Salvar a aba com texto lido, prints, destaques | Navegador → LinkBase | Token `captura`, `/api/capture/*` | P1 (loja) | Média | R$ 0 (taxa única da Web Store, a confirmar) | Baixo | Conta de desenvolvedor da loja | **Disponível** (modo desenvolvedor) | `tests/extension.spec.ts` 7/7 | Publicar na Chrome Web Store (**aprovação**) |
| API do assistente | Assistente de IA grava análises/imagens | Assistente → LinkBase | Token `analise`, `/api/analysis/*` | — | Média | R$ 0 (Pro) | Médio | Plano Pro | **Disponível** | `tests/assistant-api.spec.ts` 12/12 | Nenhuma |
| Importação de arquivos | Trazer WhatsApp, favoritos, CSV, JSON, MD, TXT, PDF | Arquivo → LinkBase | Sessão, `/api/import` | — | Média | R$ 0 | Baixo | — | **Disponível** | `tests/e2e.spec.ts` 18/18 | Nenhuma |
| Exportação completa | Sair com os dados (JSON, CSV, HTML, MD) | LinkBase → arquivo | Sessão | — | Baixa | R$ 0 | Baixo | — | **Disponível** | `tests/e2e.spec.ts` | Nenhuma |
| Compartilhar Android | Salvar pelo menu Compartilhar | App Android → LinkBase | Web Share Target (PWA) | P1 | Baixa | R$ 0 | Baixo | Aparelhos reais | **Experimental** | `tests/share.spec.ts` 21/21 + matriz em aparelhos | Homologar nos aparelhos (`docs/COMPARTILHAMENTO.md`) |
| Atalho do iPhone | Salvar pelo menu Compartilhar do iOS | iPhone → LinkBase | Atalho de 2 ações | P1 | Baixa | R$ 0 | Médio | **iPhone real** | **Experimental** — não validado no aparelho | Salvar de Safari e de app pelo atalho | Teste em iPhone real |
| **API REST v1** | Base para qualquer automação | Cliente → LinkBase (e leitura) | `/api/v1`, Bearer, 6 escopos | P1 | Média | R$ 0 incremental | Médio | Aprovação para expor | **Experimental, desligada** | `tests/connect.spec.ts` 15/15 | Aprovar exposição (`LB_CONNECT_ENABLED`) |
| **Obsidian — exportação** | Levar a biblioteca para um cofre | LinkBase → ZIP/nota/URI | `POST /export`, `GET /links/{id}/export` | P1 | Baixa | R$ 0 | Baixo (neutraliza conteúdo) | Escopo `library:export` | **Experimental, desligada** | ZIP íntegro, frontmatter, hostil neutralizado | Abrir o ZIP e a URI num Obsidian real |
| Tela “API e automações” | Criar tokens por escopo com aviso de risco; ver o estado real do catálogo | UI (Configurações) | `GET /api/connect/catalog` (sessão) + `/api/ext/tokens` | P1 | Baixa | R$ 0 | Baixo | Deploy (créditos) | **Implementada no ramo**, `tests/connect-ui.spec.ts` 2/2 | Escopo e risco visíveis; export com confirmação; sem rolagem horizontal | Revisar com o Renan e publicar no deploy único |
| Webhooks assinados | Avisar n8n/Make/Zapier de novos links | LinkBase → URL do usuário | HMAC-SHA256, replay, retries | P2 | Alta | Cabe no plano atual; fila/egress podem custar em escala | **Alto** (SSRF de saída) | Migração (tabela), egress seguro, aprovação | Planejada | Entrega com assinatura, backoff, histórico e bloqueio de rede interna | Desenho + **aprovação** de migração |
| Servidor MCP | Consultar/capturar por agente | Claude/ChatGPT → LinkBase | Fachada da v1 | P2 | Média–Alta | R$ 0 (stdio); hospedagem no remoto | Alto (injeção indireta) | v1 exposta, OAuth no remoto | Planejada (spec pronta) | `MCP_SPECIFICATION.md` §6 | Fase 1 stdio somente leitura |
| Captura por e-mail | Encaminhar e-mail e salvar só os links | E-mail → LinkBase | Endereço individual revogável | P2 | Média–Alta | Depende do provedor e do domínio (**a cotar**) | Médio (spam, dados pessoais) | Provedor de entrada, domínio, DNS, aprovação | Planejada | Só links; remetente validado; revogável | Decidir domínio e provedor de e-mail antes (**aprovação**) |
| RSS | Importar de feeds | Feed → LinkBase | Tarefa agendada | P3 | Média | R$ 0 incremental | Baixo | Agendador, SSRF no feed | Planejada | Feed escolhido, sem duplicar | Depois do webhook |
| Obsidian nível 2 | Capturar/importar notas do cofre | Obsidian → LinkBase | Plugin/Importação | P3 | Média | R$ 0 | Médio | Plugin | Planejada | Notas selecionadas, sem sincronização | Avaliar após nível 1 |
| n8n / Make / Zapier | Automações sem código | Terceiro ↔ LinkBase | v1 + webhooks | P2 | Baixa (sobre v1) | Plano do terceiro | Médio | v1 exposta, webhooks | Planejada | Receita de captura e de busca documentada | PoC no n8n **self-hosted** sobre a v1 |

Prioridades seguem o roadmap existente (nada foi reordenado; ver `ROADMAP.md`).

## 2. Estudo de viabilidade de terceiros

Avaliação **preliminar**, feita sem consultar a documentação oficial nesta sessão: cada linha precisa ser confirmada na documentação vigente antes de qualquer implementação. Nenhum conector foi construído.

Critérios (13): **(1)** API oficial estável · **(2)** autenticação (token, OAuth) · **(3)** direção útil (entrada, saída, ambas) · **(4)** limites e custo · **(5)** dados pessoais enviados · **(6)** aprovação/revisão externa de app · **(7)** risco de termos de uso · **(8)** complexidade · **(9)** valor para o usuário do LinkBase · **(10)** custo de manutenção · **(11)** segurança · **(12)** licença do projeto/serviço · **(13)** recomendação.

| Serviço | Acesso conhecido (a confirmar) | Direção útil | Barreiras prováveis | Valor | Recomendação |
|---|---|---|---|---|---|
| Notion | API pública, integração interna por token ou OAuth | Saída (criar páginas) | Dados pessoais saem para terceiro; mapeamento de propriedades | Médio | Fase 3, saída, com consentimento |
| Raindrop.io | API REST, OAuth/token de teste | Entrada (migração) | Estrutura de coleções | Alto (migração) | Importador por arquivo antes de API |
| Karakeep | Auto-hospedado, API REST, AGPL-3.0 | Entrada | **AGPL**: nenhum código copiado (decisão existente) | Médio | Importação por exportação do usuário |
| Linkwarden | Auto-hospedado, API REST, AGPL-3.0 | Entrada | Idem | Médio | Idem |
| Readwise / Reader | API com token do usuário | Entrada (destaques) | Plano pago do usuário | Médio | Fase 3 |
| Instapaper | API exige aprovação do serviço | Entrada | Aprovação externa | Baixo–Médio | Importar CSV exportado |
| Zotero | API Web com chave do usuário | Entrada/saída | Modelo bibliográfico diferente | Médio | Fase 3+ |
| Telegram | Bot API por token de bot | Entrada (encaminhar link ao bot) | Bot hospedado e identidade do usuário | **Alto** (captura móvel) | Candidato à captura, sem app nativo |
| Discord | Bots e webhooks | Entrada/saída | Servidor do usuário | Baixo | Depois |
| Slack | Apps, OAuth, webhooks de entrada | Entrada/saída | Revisão de app para distribuição | Baixo (pessoal) | Depois |
| Google Drive | API com OAuth | Saída (backup) | **Escopos sensíveis exigem verificação do Google**; dados pessoais | Médio (backup externo é P0) | Avaliar após o backup por Postgres dump |
| OneDrive | Microsoft Graph, OAuth | Saída | Registro de app e permissões | Médio | Idem |
| GitHub | API REST (já usada no Office e nas fichas) | Entrada (stars) | Limites de requisição | Médio | Importar stars por token do usuário |
| Google Sheets | API com OAuth | Saída | Escopos sensíveis | Baixo (CSV resolve) | Não priorizar |
| Excel | Arquivo ou Graph | Saída | CSV já cobre | Baixo | Não priorizar |
| Logseq | Arquivos Markdown locais | Saída | Estrutura de blocos | Médio | Reaproveitar o export em Markdown |
| Apple Notes | Sem API pública conhecida | — | Inviável sem app nativo | Baixo | Não fazer |
| Google Keep | Acesso público limitado | — | Sem API adequada ao pessoal | Baixo | Não fazer |

Regra geral: **entrada por arquivo exportado pelo usuário** vence integração por API de terceiro enquanto não houver demanda; OAuth com dados pessoais só com aprovação, política de privacidade atualizada e revogação testada.
