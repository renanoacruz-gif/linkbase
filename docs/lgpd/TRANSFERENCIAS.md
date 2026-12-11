# Transferência internacional de dados: registro e checklist

Base: LGPD arts. 33 a 36 e Res. CD/ANPD 19/2024 (cláusulas-padrão contratuais; prazo de adequação encerrado em 23/08/2025). Rascunho para revisão jurídica.

| Fornecedor | Papel | Dados | Local | Mecanismo que cobre o Brasil | Evidência | Status |
|---|---|---|---|---|---|---|
| Neon | operador (banco) | toda a biblioteca, contas, sessões (hash) | Ohio, EUA (`us-east-2`) | A confirmar: DPA do Neon e se as cláusulas-padrão da ANPD estão incorporadas | link/versão do DPA | **pendente** |
| Cloudflare | operador (Worker, Containers, R2 dos backups, Email Routing) | tráfego, container, backups do banco | global | A confirmar: DPA da Cloudflare | link/versão do DPA | **pendente** |
| Resend | operador (e-mail transacional) | e-mail do destinatário e conteúdo do aviso | `sa-east-1` (Brasil) para o domínio, mas o provedor é estrangeiro | A confirmar | link/versão do DPA | **pendente** |
| GitHub | operador (CI, backup workflow) | segredos de CI; dumps passam pelo runner até o R2 | EUA | A confirmar | | **pendente** |
| Google Fonts | terceiro (o navegador do usuário carrega) | IP do visitante | global | Avaliar hospedar as fontes no próprio domínio para eliminar o envio | | **avaliar** |
| Provedores de IA (opcional) | operador escolhido pelo usuário, com a chave dele | trechos de conteúdo, por escolha do usuário | variável | Consentimento do usuário; texto na política | | coberto no texto |

## O que fazer
1. Abrir o DPA/termos de cada fornecedor (conta do Renan) e anotar se há cláusulas-padrão ou mecanismo equivalente reconhecido; colar o link e a data na coluna Evidência.
2. Onde faltar, pedir ao fornecedor a incorporação das cláusulas-padrão da ANPD ou avaliar a alternativa com o advogado.
3. Revisar este registro a cada novo fornecedor e atualizar `/privacidade`.
