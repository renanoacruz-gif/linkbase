# INVENTÁRIO DE TELAS

Base: `main` @ `080b228`. Medido em Chrome (build de produção local) em 10 resoluções (320×568, 360×800, 390×844, 430×932, 768×1024, 1024×768, 1366×768, 1440×900, 1920×1080, 2560×1080) — 27 telas × 10 = 270 medições; dados brutos em `dados/baseline-antes.json`; capturas em `EVIDENCIAS_ANTES_DEPOIS/antes/` (4 resoluções: 390, 768, 1366, 2560).

\* O 403 vem do proxy do ambiente de teste, que bloqueia `fonts.googleapis.com`; não é defeito do app (mas ver SEC-10: dependência de terceiro).

Navegação: desktop = barra lateral (Início, Caixa de entrada, Biblioteca, Coleções, Projetos, Prompts, Assistente, Mapa de conhecimento; rodapé: Meu uso, Lixeira, Configurações) + busca ⌘K + botão Adicionar; celular = barra inferior (Início, Biblioteca, Buscar, Projetos, Assistente) + botão flutuante + (Menu). `Pular para o conteúdo` existe.

| Rota | Acesso | Função | h1 (nº por viewport) | Overflow-X | Erros de console* | Alvos <24 px (390 px) |
|---|---|---|---|---|---|---|
| `/login` | público | Entrar / criar conta / lista de espera (painel .pitch no desktop) | 1 | não | nenhum | 1 |
| `/conheca` | público | Landing institucional | 1 | não | nenhum | 8 |
| `/lp/estudos` | público | Landing de anúncio | 1 | não | nenhum | 8 |
| `/lp/prompts` | público | Landing de anúncio | 1 | não | nenhum | 8 |
| `/lp/ferramentas` | público | Landing de anúncio | 1 | não | nenhum | 8 |
| `/lp/abas` | público | Landing de anúncio | 1 | não | nenhum | 8 |
| `/lp/whatsapp` | público | Landing de anúncio | 1 | não | nenhum | 8 |
| `/privacidade` | público | Termos, Política de Privacidade, Extensão, Direitos | 1 | não | nenhum | 0 |
| `/office` | público | Escritório virtual (portão próprio, exige MFA/autorização; redireciona a /login sem sessão) | 1 | não | nenhum | 1 |
| `/` | logado | Início: busca/colar link, cartão do fichário, Revisão da semana, recentes, categorias, projetos | 1 | não | nenhum | 4 |
| `/biblioteca` | logado | Lista + Ficha (mestre-detalhe), filtros, ordenação, 3 visões | 1,2 | não | 403 fontes Google (ambiente) | 1 |
| `/buscar` | logado | Busca com perguntas sugeridas e filtros | 0 | não | 403 fontes Google (ambiente) | 1 |
| `/mapa` | logado | Mapa de conhecimento (grafo d3-force) | 0 | não | 403 fontes Google (ambiente) | 1 |
| `/projetos` | logado | Projetos e sugestões de relação | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/colecoes` | logado | Coleções e sugestões rápidas | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/entrada` | logado | Caixa de entrada (fila de triagem) | 1 | não | 403 fontes Google (ambiente) | 63 |
| `/comece` | logado | Como usar (primeiros passos) | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/importar` | logado | Importar lista/WhatsApp/Favoritos/CSV | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/lixeira` | logado | Lixeira | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/compartilhar` | logado | Destino do Web Share Target / salvar | 0 | não | 403 fontes Google (ambiente) | 1 |
| `/extensao` | logado | Página da extensão | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/atalho` | logado | Atalho iOS/Android | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/uso` | logado | Meu uso | 1 | não | 403 fontes Google (ambiente) | 2 |
| `/prompts` | logado | Biblioteca de prompts | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/assistente` | logado | Assistente (perguntar à biblioteca) | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/configuracoes` | logado | Configurações (Aparência, Processamento, IA, Integrações, Backup, Plano, Privacidade) | 1 | não | 403 fontes Google (ambiente) | 1 |
| `/ficha` | logado | Ficha da referência | 1 | não | 403 fontes Google (ambiente) | 3 |

Observações: `/office` sem sessão redireciona a `/login` (comportamento esperado). `/biblioteca` tem 0 ou 2 `<h1>` conforme a largura (lista e ficha lado a lado) — ver BACKLOG UX-04/A11Y-LP. Sem overflow horizontal em nenhuma combinação.
