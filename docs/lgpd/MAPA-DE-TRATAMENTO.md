# Mapa de tratamento de dados pessoais

Registro simplificado das atividades (LGPD art. 37). Rascunho para revisão jurídica. O texto público equivalente está em `/privacidade` → Bases legais.

| Atividade | Titulares | Dados | Finalidade | Base legal (art. 7º) | Compartilhamento | Retenção |
|---|---|---|---|---|---|---|
| Conta e login | usuários | e-mail, nome, hash da senha, sessões | autenticar | execução de contrato (V) | Cloudflare, Neon | enquanto a conta existir; contas não confirmadas: 7 dias |
| Biblioteca (links, notas, arquivos, capturas da extensão) | usuários | conteúdo salvo | operar o serviço | execução de contrato (V) | Cloudflare, Neon | até exclusão pelo usuário (Lixeira não esvazia sozinha) |
| Captura de tela da extensão; selo "já salvo" | usuários | print; endereço das páginas abertas | funções opcionais | consentimento (I) | Cloudflare, Neon | print: com o item; selo: 30 min na sessão do navegador |
| IA com chave própria | usuários | trechos do conteúdo; chave (cifrada); log de uso | funções opcionais | consentimento (I) | provedor de IA escolhido | até o usuário remover |
| E-mails de verificação, redefinição, convite e 2 lembretes | usuários e pessoas da lista de espera | e-mail | entregar o aviso pedido | execução de contrato/procedimentos preliminares (V) | Resend | token de convite até expirar |
| Lista de espera | interessados | e-mail, WhatsApp (opcional), página de origem, utm | enviar o convite | consentimento (I) para o WhatsApp; V para o e-mail | Resend | até a conta ser criada ou o pedido ser apagado |
| Limites de uso e antiabuso | visitantes e usuários | IP em contadores temporários | proteger o serviço | legítimo interesse (IX) | Cloudflare, Neon | contadores temporários |
| Backup | usuários | dump do banco | continuidade | legítimo interesse (IX) / execução de contrato | Cloudflare R2, GitHub Actions | 30 dias |
| Pedido "Avise-me quando abrir" (Pro) | usuários | conta, ponto da tela | avisar o lançamento | consentimento (I) | Neon | até cancelar |

## Itens para o advogado decidir
- O legítimo interesse (IX) para antiabuso e backup precisa de teste de proporcionalidade documentado.
- Se há base mais adequada que "execução de contrato" para o e-mail da lista de espera.
- Se o LinkBase se enquadra como agente de pequeno porte (Res. 2/2022) e como serviço abrangido pelo ECA Digital (Lei 15.211/2025).
- RIPD (relatório de impacto): necessário? A extensão lê páginas logadas.
