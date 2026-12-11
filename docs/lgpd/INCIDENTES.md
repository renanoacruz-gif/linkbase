# Roteiro de resposta a incidentes de segurança com dados pessoais

Base: LGPD art. 48 e Res. CD/ANPD 15/2024. Rascunho técnico para revisão jurídica; não é parecer.

## Prazos
| Passo | Prazo | Contagem |
|---|---|---|
| Comunicar a ANPD (se risco ou dano relevante aos titulares) | 3 dias úteis | do conhecimento de que o incidente afetou dados pessoais |
| Comunicar os titulares afetados | 3 dias úteis | idem |
| Complementar a comunicação | 20 dias úteis | da comunicação preliminar |
| Guardar o registro do incidente (comunicado ou não) | mínimo 5 anos | |

Agentes de tratamento de pequeno porte têm prazos em dobro, se o enquadramento for confirmado (Res. CD/ANPD 2/2022). Até confirmar, trabalhar com os prazos simples.

## Passos
1. **Conter** (mesmo dia): revogar sessões (`auth/logout-others` por conta ou limpar `sessions`), girar `APP_SECRET`/`CRON_SECRET`/chave do Resend/`DATABASE_URL` conforme o que vazou (segredos de produção só o Renan digita), suspender a conta afetada.
2. **Registrar**: data/hora de ciência, o que aconteceu, quais dados e quantos titulares, causa provável, medidas. Preencher a tabela de registro abaixo.
3. **Avaliar o risco**: houve dado pessoal? Conteúdo de bibliotecas, e-mails, senhas (hash), chaves de IA (cifradas)? Há risco ou dano relevante? Na dúvida, consultar o advogado no mesmo dia.
4. **Comunicar** (3 dias úteis): ANPD (formulário eletrônico no site da ANPD) e titulares afetados por e-mail (`suporte@getlinkbase.app`), com: o que ocorreu, dados afetados, riscos, medidas tomadas, o que o titular deve fazer, contato.
5. **Corrigir e aprender**: correção, teste de regressão, nota no `docs/OPERACAO.md`.

## Fontes de ciência (onde um incidente pode aparecer)
Aviso de usuário no suporte@, alerta do Cloudflare/Neon/GitHub, picos no Office → Operações, falha do backup/restauração, relato de pesquisador.

## Registro (preencher por incidente; guardar 5 anos fora do repositório público se houver dados pessoais)
| Data de ciência | Descrição | Dados e titulares afetados | Risco relevante? | ANPD (data) | Titulares (data) | Medidas | Encerrado em |
|---|---|---|---|---|---|---|---|
