# Roadmap — LinkBase Connect

**Não altera as prioridades existentes** (P0–P3, em `docs/STATUS.md` e nos documentos do projeto). O Connect entra como trilha adicional, na ordem em que cada passo é aditivo e reversível. Itens marcados **(aprovação)** só começam com autorização específica do Renan.

Prioridades vigentes, para referência: **P0** A1/A2, backup externo, deploy único agrupado em 30/11 · **P1** central e métricas na `main`, M3/C2, Resend + `SUPPORT_EMAIL`, Chrome Web Store, beta, tirar arquivos de `bytea` antes do Pro/Fundador · **P2** Asaas, fiscal, jurídico, infraestrutura paga, Instincit · **P3** pgvector, .docx, transcrição, iOS nativo, Firefox/Safari, Family/Team.

## Fases

| Fase | Entrega | Pré-requisito | Aprovação | Critério de aceite |
|---|---|---|---|---|
| **0 — Fundação** (**feita**, ramo `feat/linkbase-connect`) | Contrato/registro, escopos, API v1 + OpenAPI, exportação Obsidian, barramento de eventos, catálogo honesto; sem migração; desligada | — | — | Typecheck limpo; 37 testes novos passam (39 com a tela); regressão das suítes existentes sem novas falhas (`TEST_REPORT.md`) |
| **1 — Exposição controlada** | Integrar o ramo à `main` e ligar `LB_CONNECT_ENABLED=all` no **mesmo deploy único** de 30/11 ou posterior | Revisão do ramo; plano de deploy | **(aprovação)**: exposição pública da API, deploy | v1 responde em produção com token de teste; `GET /api/v1/openapi.json` público; `connect-closed` ainda passa com a variável vazia |
| **2 — Tela “Integrações”** (**feita no ramo**, vai no mesmo deploy) | Gerar token por escopo, aviso de risco (`library:export` = alto), estado de cada integração; revogar pela lista de conexões já existente | Fase 1 (a geração de token só aparece com a v1 ligada) | Deploy | Escopos e risco visíveis; revogação em 1 clique; sem rolagem horizontal nas 6 resoluções |
| **3 — Endurecimento** | Expiração/rotação de token; log de integração persistido (sem dados pessoais); CI mínimo | Fase 1 | **(aprovação)**: migração de banco | Token expira sozinho; chamadas auditáveis; CI roda typecheck + suítes a cada ramo |
| **4 — Automação** | Webhooks assinados (HMAC, replay, backoff, histórico, egress que bloqueia rede interna); PoC no n8n self-hosted; MCP stdio somente leitura | Fase 3 | **(aprovação)**: migração, saída de rede, e exposição do MCP | Entrega assinada e reentrega testadas; SSRF de saída bloqueado; MCP conforme `MCP_SPECIFICATION.md` §6 |
| **5 — Ampliação** | Captura por e-mail; RSS; MCP remoto (OAuth); conectores de terceiros por prioridade de demanda | Fase 4 | **(aprovação)**: provedor/domínio/DNS, custo, OAuth, dados pessoais, política de privacidade | Critérios da matriz em `INTEGRATION_REGISTRY.md`; cada um com teste e catálogo atualizado |

## Dependências com o roadmap existente

| Item existente | Relação |
|---|---|
| Deploy único agrupado em 30/11 | A Fase 1 deve **entrar nesse deploy** para não gastar créditos (15 por deploy) |
| Chrome Web Store (P1) | A extensão segue com `captura`; a loja não depende do Connect |
| Mover arquivos de `bytea` (P1) | Antes de liberar exportação em escala para Pro/Fundador |
| Resend + `SUPPORT_EMAIL` (P1) | Pode servir de base ao e-mail de saída; **captura** por e-mail é outro passo |
| Backup externo (P0) | Prioridade acima de conectores de nuvem (Drive/OneDrive) |
| pgvector (P3) | `semantic=true` usa a similaridade que existir hoje, com a chave do usuário |

## Próximas integrações recomendadas (ordem)

1. ~~Tela “Integrações”~~ (feita no ramo).
2. **Expiração de token** (Fase 3): fecha o maior risco residual de baixo custo.
3. **Webhooks com HMAC** (Fase 4): habilita n8n/Make/Zapier.
4. **PoC n8n self-hosted** sobre a v1: valida o desenho antes de qualquer conector pago.
5. **MCP stdio somente leitura**: valor imediato para agentes, sem exposição pública.
6. **Captura por e-mail**: só após decidir domínio e provedor.

## O que **não** será feito sem decisão

Exclusão por token, escopos administrativos, sincronização bidirecional, conectores com envio de dados pessoais a terceiros, serviços pagos, domínio, DNS, publicação em lojas.
