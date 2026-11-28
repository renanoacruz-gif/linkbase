# Estimativa de custo — LinkBase Connect

**Tudo aqui é estimativa.** Nenhum preço vigente de Netlify, Neon ou de provedores de e-mail foi consultado nesta sessão; por isso os valores em dinheiro ficam como fórmula a preencher e só o custo **incremental do Connect** é quantificado em carga. O custo desta fase é **R$ 0**: sem serviço contratado, sem domínio, sem migração, sem infraestrutura nova.

## 1. Hipóteses (ajuste conforme o uso real)

| Parâmetro | Valor | Observação |
|---|---|---|
| Usuários com API ativa (Pro com token) | 5% da base | Hipótese; hoje a API é só do Pro |
| Requisições automáticas por usuário de API/dia | 200 | Ex.: n8n salvando e buscando |
| Instruções SQL por requisição | ~3 | Busca do token + limite (upsert) + consulta |
| Exportações por mês, por usuário que exporta | 2 (5% da base) | ZIP gerado em memória, não armazenado |
| Biblioteca média | 800 itens | Exportação máx. 5 000 itens |
| Pico/média | 10× | Rajadas de automação |

## 2. Carga incremental por cenário

| Usuários | Com API ativa | Requisições/dia | Média/min | Pico ≈ req/s | SQL/dia | Exportações/mês |
|---|---|---|---|---|---|---|
| 100 | 5 | 1 000 | 0,7 | < 1 | 3 000 | 10 |
| 1 000 | 50 | 10 000 | 7 | ≈ 1 | 30 000 | 100 |
| 10 000 | 500 | 100 000 | 69 | ≈ 12 | 300 000 | 1 000 |
| 100 000 | 5 000 | 1 000 000 | 694 | ≈ 116 | 3 000 000 | 10 000 |

Sem custo incremental de armazenamento: o ZIP não é guardado, os eventos vivem em memória e não há tabela nova. O limite de requisições usa linhas por conta/classe (poucas por usuário ativo).

## 3. Leitura por cenário

| Cenário | Conclusão | Risco principal |
|---|---|---|
| **100** | Cabe no plano gratuito atual; custo incremental **R$ 0** | A trava real é o deploy (créditos esgotados, pausado até 30/11/2026) |
| **1 000** | Provável que caiba; **confirmar** consumo de funções no painel | Funções serverless e conexões Neon no limite do Free |
| **10 000** | Em geral exige plano pago de hospedagem e de banco | Conexões simultâneas ao Postgres; limite de requisições no próprio Postgres vira gargalo |
| **100 000** | Exige rever arquitetura: pool/réplica, limite fora do Postgres (cache em memória compartilhada), fila para webhooks | Exportação de 5 000 itens por pico; egress; custo de operação |

## 4. Fórmula para preencher com os preços vigentes

```
custo_mensal ≈ (requisições_mês × preço_por_invocação)
             + (horas_computação_banco × preço_hora)  + (armazenamento_GB × preço_GB)
             + (saída_de_rede_GB × preço_GB)          + (deploys_mês × créditos_por_deploy × preço_crédito)
requisições_mês = usuários × 5% × 200 × 30        (ex.: 10 000 usuários → 3 000 000)
```

Regra prática já conhecida: **cada deploy consome 15 créditos** e há 20 deploys por ciclo — agrupar mudanças em um único deploy continua mais barato do que qualquer ajuste de arquitetura.

## 5. Custo adicional das próximas integrações

| Integração | Custo adicional | Quem paga |
|---|---|---|
| Webhooks | Saída de rede + fila/reentrega; cresce com eventos × assinaturas | Plataforma |
| Captura por e-mail | Provedor de entrada (a cotar), domínio, DNS | Plataforma |
| MCP stdio | Nenhum | — |
| MCP remoto | Hospedagem do endpoint; autenticação OAuth | Plataforma |
| Busca semântica via API (`semantic=true`) | Chamadas de IA com a **chave do próprio usuário** | Usuário |
| Notion/Drive/OneDrive | Sem custo de API na maioria; custo de **verificação e conformidade** (privacidade) | Plataforma |
| n8n | Self-hosted: infraestrutura do usuário; nuvem: plano do usuário | Usuário |

## 6. O que não gera custo agora

Nada foi contratado, comprado ou publicado. Ligar a v1 em produção (`LB_CONNECT_ENABLED`) não cria custo fixo; só o consumo de funções e de banco por requisição, e depende de aprovação e de um deploy.
