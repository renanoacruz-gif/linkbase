# Uso

## Primeiro acesso

Contas novas começam 100% vazias (sem projetos, itens ou exemplos) e abrem na tela **Como usar** (`/comece`), que explica o funcionamento, as formas de salvar e onde aplicar. Cada conta enxerga somente os próprios dados.

## Convites, contas e senha

- **Administrador** (e-mail em `OWNER_EMAIL`): Configurações → **Convites e usuários**. Gere um convite (e-mail opcional, validade de 1, 7 ou 30 dias), copie o link ou envie pelo WhatsApp. O link aparece uma única vez e vale para um único cadastro.
- **Cadastro aberto (`ALLOW_SIGNUP=true` + e-mail configurado):** quem se cadastra recebe um link de 24 horas, de uso único, e só entra depois de confirmá-lo (o link também abre a sessão). Quem tenta entrar sem confirmar pode pedir um novo link. Em Usuários, contas pendentes aparecem como “não verificado” e são removidas após 7 dias pela rotina `/api/cron`. Contas criadas antes da verificação contam como confirmadas. A conta principal não precisa confirmar. Com o cadastro aberto ligado, o convite é ignorado e todo cadastro confirma o e-mail; convites só valem com `ALLOW_SIGNUP=false`.
- **Esqueceu a senha?** Na tela de entrada, “Esqueci minha senha”. Com e-mail configurado (`RESEND_API_KEY` + `EMAIL_FROM`) a pessoa recebe um link de 1 hora. Sem e-mail, o administrador gera o link em **Usuários → Nova senha** (vale 24 horas, uso único, encerra as sessões antigas).
- **Excluir conta:** Configurações → Conta → Excluir conta (senha + digitar EXCLUIR). Apaga em definitivo a biblioteca, arquivos, projetos, coleções, prompts, chaves e tokens; a conta do administrador não pode ser excluída por aqui. Exporte antes, em “Importação, exportação e backup”.
- **Termos e Privacidade:** página pública em `/privacidade`, ligada ao login, ao cadastro e a Configurações → Privacidade.
- O administrador vê só quem tem conta e quantos itens cada um guardou, nunca o conteúdo das bibliotecas.

## IA: chave própria

Não existe cota ou chave de IA compartilhada. Cada conta que quiser IA cadastra o próprio provedor e a própria chave em Configurações → Inteligência artificial; o custo é cobrado pelo provedor na conta de quem cadastrou, e os limites diários/mensais são por conta. Contas comuns usam os hosts oficiais (OpenAI, Anthropic, Gemini, Groq) ou uma API compatível em https público; servidor local (Ollama) e URLs livres são exclusivos do administrador. As chamadas de IA passam pela proteção contra acesso a redes internas.

## Navegação

| Dispositivo | Navegação |
|---|---|
| Computador | Menu lateral recolhível (⌘/Ctrl+\\), barra superior com pesquisa (⌘/Ctrl+K) e **Adicionar** |
| Tablet | Trilho de ícones (expande ao tocar no botão de menu); Biblioteca em lista + ficha a partir de 900 px |
| Celular | Barra inferior: Início · Biblioteca · Buscar · Projetos · Assistente. Botão **+** para adicionar. Entrada, Coleções, Prompts, Mapa e Importar ficam no topo da Biblioteca; Configurações no ícone de engrenagem |

Atalhos: `⌘/Ctrl+K` pesquisar · `N` adicionar · `/` pesquisar · `G` + `H/B/E/P/C/A/M/S` navegar · `?` ajuda.

## Adicionar

- **Botão Adicionar / +**: cole 1 link, dezenas de links ou mensagens inteiras do WhatsApp. Duplicados são detectados e o contexto é anexado ao registro existente.
- **Nota**: aba “Nota” (sem endereço).
- **Arquivo**: PDFs/documentos (texto extraído, privados por padrão); HTML de favoritos, CSV, JSON, Markdown, TXT.
- **Arrastar e soltar** em qualquer tela (arquivos ou links).
- **Celular**: Android com app instalado → Compartilhar → LinkBase. iPhone → atalho “Abrir URL” (Configurações → Integrações) ou colar no +.
- **Navegador do computador**: botão “Salvar no LinkBase” (Configurações → Integrações) arrastado para a barra de favoritos.
- **Sem internet**: o link fica no dispositivo e é enviado ao reconectar.

## Importar uma lista de referências

Importar → **Lista de referências** → cole a lista (uma por linha, tabela Markdown, CSV ou JSON) → informe o total declarado (opcional, para auditoria) → Importar.

A auditoria mostra declarados × reconhecidos × novos × com endereço × a identificar × duplicados, linhas ignoradas e o progresso da análise. Linhas sem URL viram **pendentes de identificação** — abra a ficha → “Localizar possíveis endereços” (domínio informado, itens da biblioteca, busca no GitHub) → confirme “É este” ou digite o endereço.

## Ficha

Resumo, o que faz, para que serve, como usar, categorias, tags, preço, open source, plataformas, instalação, requisitos, datas, status do link, origem da análise (regras ou IA), limitações declaradas, dados do GitHub (licença, estrelas, manutenção, release, dependências), análise específica do tipo, minhas anotações, decisão, prioridade, privacidade, projetos, coleções, relacionadas, histórico de análises e conteúdo lido.

Campos editados manualmente nunca são sobrescritos por novas análises.

## Biblioteca

Lista compacta (com ficha ao lado em telas largas), grade visual e tabela detalhada. Filtros combinados (categoria, tipo, preço, plataforma, instalação, minha relação, status do link, registro, favoritos, período). Seleção múltipla: status, tags, categorias, coleção, projeto, favoritar, reanalisar, verificar links, excluir.

## Pesquisa

Perguntas em linguagem natural (“Quais ferramentas gratuitas substituem aplicativos pagos?”). O LinkBase identifica filtros implícitos (gratuito, Docker, Windows, repositórios), expande sinônimos, cita projetos mencionados e explica cada resultado. Com embeddings configurados, soma similaridade semântica.

## Assistente

Responde com base nos registros, cita `[#número]` com acesso direto às fichas e separa “Da sua biblioteca” de “Fora da biblioteca”. Sem IA, monta respostas por busca local (planos de estudo, skills não utilizadas, itens instaláveis).

## Projetos

Contas novas começam sem projetos: crie o primeiro em **Projetos → Novo projeto**. Preencha descrição, stack e palavras-chave para melhorar as sugestões. Cada sugestão traz o motivo; aceite, rejeite ou defina a finalidade (design, frontend, backend, banco, IA, integrações, segurança, performance, marketing, monetização, deploy, documentação). **Gerar prompt de implementação** combina as referências selecionadas.

## Caixa de entrada

Em análise · Identificar · Duplicidades (mesclar / manter e vincular / não é duplicata) · Sugestões (projetos e conexões) · Revisar (mudanças detectadas, indisponíveis, falhas) · Conflitos de sincronização.

## Mapa de conhecimento

Grafo navegável com relações reais entre referências, categorias e projetos. Arrastar, zoom (roda/pinça), destacar por texto, clicar para abrir.
