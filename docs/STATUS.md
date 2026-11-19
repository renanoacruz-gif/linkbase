# Status da versão 1.0

## Concluído e testado

| Requisito | Situação |
|---|---|
| Cadastro individual, em lote, mensagens do WhatsApp coladas | ✅ |
| Importação: WhatsApp exportado, favoritos HTML, CSV, JSON, Markdown, TXT, PDFs/documentos, notas | ✅ |
| Base inicial com auditoria (declarado × reconhecido × criado × duplicado × incompleto) | ✅ |
| Pendentes de identificação sem URL inventada + candidatos + validação | ✅ |
| Duplicidades (URL normalizada, redirecionamento, título) + mesclar sem perder informação | ✅ |
| Leitura real de páginas (metadados, JSON-LD, texto principal), PDF, API do GitHub | ✅ |
| Status: disponível, redirecionado, indisponível, privado, bloqueado, removido, arquivado, inválido | ✅ |
| Ficha completa + campos condicionais por tipo + histórico preservado | ✅ |
| Classificação local (24 categorias, múltiplas por item), tipos, preço, plataformas, instalação | ✅ |
| Relações: guia↔repositório, documentação, repositório↔site, alternativas (gratuitas), semelhantes | ✅ |
| Busca textual explicada + intenção + filtros; busca semântica com embeddings | ✅ |
| Assistente com citações e separação biblioteca × externo; funciona sem IA | ✅ |
| Projetos (8 iniciais), finalidades, sugestões explicadas, aceitar/rejeitar, prompt de implementação | ✅ |
| Coleções, prompts com versões, status pessoal, favoritos, prioridade, decisões, anotações | ✅ |
| Lista / grade / tabela, filtros combinados, seleção múltipla e edição em lote | ✅ |
| Caixa de entrada, mapa de conhecimento navegável | ✅ |
| IA multi-provedor, cache, orçamento, fallback, IA desligada por padrão | ✅ (testado com provedor compatível simulado) |
| Verificação periódica de links e reavaliação sinalizada | ✅ |
| Exportação JSON/CSV/HTML/MD e restauração (mesclar/substituir) | ✅ |
| PWA: manifest, service worker, offline, fila offline, sincronização, conflitos, atualização controlada | ✅ |
| Share target (Android/desktop), página de compartilhamento, bookmarklet | ✅ |
| Segurança: SSRF, isolamento por usuário, CSRF (Origin), limites, chaves cifradas | ✅ |
| Validação em 375×812, 390×844, 800×1280, 1366×768, 1920×1080, 2560×1080 | ✅ |

## Depende de configuração

| Item | O que fazer |
|---|---|
| Base inicial de 196 referências | A lista não veio anexada. Importar → Base inicial |
| Acesso pelo celular fora da rede | Publicar com HTTPS (Cloudflare Tunnel, Tailscale ou Vercel+Supabase) |
| IA (resumos ricos, assistente redigido, busca semântica) | Configurações → IA → provedor + modelo + embeddings |
| GitHub sem limite apertado | `GITHUB_TOKEN` |
| Notificações push | Chaves VAPID |

## Limitações conhecidas

- **Transcrições de vídeo**: o YouTube não oferece transcrição por API pública sem autenticação; a ficha declara a limitação e não inventa conteúdo.
- **Sites com bloqueio anti-robô ou login**: status “bloqueado”/“privado”; nada é contornado.
- **iPhone**: Safari não suporta Web Share Target; use o atalho do app Atalhos. Push no iOS só com o app instalado na Tela de Início.
- **Splash no iOS**: usa cor de fundo e ícone; imagens de abertura por tamanho de tela não foram geradas.
- **Busca semântica**: cálculo em memória; acima de ~20 mil itens, migrar vetores para `pgvector`.
- **Documentos .docx**: armazenados e baixáveis; extração de texto implementada para PDF, TXT, MD, CSV, JSON e HTML.
- **Testes de rede externa**: o ambiente de construção bloqueia internet; leitura de páginas, GitHub e IA foram validadas com servidores locais equivalentes (mesmo código de produção). A leitura de sites reais acontece no seu servidor.
