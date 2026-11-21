# Chrome Web Store — material de envio (extensão 1.1.1)

Tudo para preencher o Developer Dashboard. Textos em pt-BR, prontos para colar. Gerar os arquivos:

```bash
node scripts/build-extension.mjs --store   # store/linkbase-extensao-loja-<versão>.zip (manifest sem "key")
node scripts/store-assets.mjs              # store/screenshot-*.png, promo-*.png
```

Verificado contra o código em 21/11/2026: nenhum código remoto (nada de `eval`, `new Function`, `importScripts` ou script/fonte externos; única URL fixa é o servidor do LinkBase), `Readability.js` empacotado em `vendor/`.

## Antes de enviar

| # | Passo | Observação |
|---|---|---|
| 1 | Conta de desenvolvedor (taxa única de US$ 5), verificação em duas etapas ligada | Declarar-se **não comerciante** (sem cobrança dentro da extensão) |
| 2 | Definir `SUPPORT_EMAIL` no Netlify e criar a caixa | Aparece em `/privacidade`; o painel também pede e-mail de contato |
| 3 | Mergear e publicar os PRs #1 a #4 (política de privacidade no ar) | A URL da política precisa estar pública antes do envio |
| 4 | Configurar Resend + `ALLOW_SIGNUP=true` (cadastro aberto) | Sem isso a extensão não traz contas novas |
| 5 | Criar a **conta de revisão** já confirmada (ver abaixo) | O revisor precisa entrar e não consegue confirmar e-mail |
| 6 | Trocar as capturas por versões sem `localhost` (ver abaixo) | Cosmético, mas melhora a aprovação |
| 7 | Enviar o `.zip` como **rascunho**, copiar o **Item ID** | Ver "Depois da aprovação" |

## Aba Pacote
Enviar `store/linkbase-extensao-loja-1.1.1.zip`. A loja atribui o ID e rejeita o campo `key`, por isso o pacote da loja é gerado sem ele; o pacote de modo desenvolvedor (`public/downloads`) segue com a chave.

## Aba Ficha da loja

- **Nome:** LinkBase — Salvar no cofre
- **Resumo (máx. 132):** Salva a aba atual no seu LinkBase com texto legível, metadados, trechos, imagens, código e print — lidos no seu navegador.
- **Categoria:** Produtividade · **Idioma:** Português (Brasil)
- **Site oficial / política de privacidade:** `https://linkbaseapp.netlify.app/privacidade` · **Suporte:** o e-mail definido em `SUPPORT_EMAIL` (ou `https://linkbaseapp.netlify.app/extensao`)

**Descrição detalhada**

```
Salve a página que você está lendo na sua biblioteca pessoal do LinkBase e encontre depois, sem perder o contexto.

O QUE ELA FAZ
• Um clique (ou Alt+Shift+S) salva a aba atual: texto legível, título, metadados, dados estruturados, imagens, vídeos e blocos de código.
• Selecione um trecho e salve só ele, pelo menu do botão direito. Também salva links e imagens.
• Alt+Shift+L salva a aba direto, sem abrir janela.
• Painel lateral para buscar na sua biblioteca sem sair da página.
• Sem conexão? A captura fica numa fila no navegador e é enviada sozinha depois.
• Salve todas as abas da janela de uma vez (plano Pro).

VOCÊ NO CONTROLE
• Nada é lido antes de você pedir. A leitura acontece no seu navegador, na aba que você escolheu.
• Valores de formulários, campos ocultos, tokens, cookies e scripts não são enviados.
• Lista de sites que nunca são lidos (banco, e-mail, intranet).
• O selo "já salvo" no ícone é opcional e vem desligado.
• Os dados vão somente ao seu LinkBase, por HTTPS, com uma chave que você revoga quando quiser. Não vendemos nem usamos para publicidade.

REQUISITOS
• Uma conta no LinkBase (gratuita). O plano Grátis tem limites: 300 itens e 10 capturas completas por mês; acima disso a extensão salva só o endereço e o LinkBase lê a página pelo servidor.
• Chrome ou Edge no computador.

Política de privacidade completa: https://linkbaseapp.netlify.app/privacidade
```

**Imagens** (`store/`): ícone 128×128 vem do pacote; capturas `screenshot-1…5` (1280×800); promo pequeno `promo-pequeno-440x280.png`; marquee `promo-marquee-1400x560.png` (opcional).

> As capturas partem dos testes e mostram dados de teste (`localhost`, "Kit Homelab Pro"). Antes de enviar, rode `npx playwright test tests/extension.spec.ts` com uma página mais neutra na fixture (ou refaça as capturas no servidor real) e rode `node scripts/store-assets.mjs` de novo.

## Aba Práticas de privacidade

**Finalidade única:** Salvar a página aberta (ou trecho, link ou imagem) na biblioteca pessoal do usuário no LinkBase e permitir buscá-la depois.

**Justificativa de cada permissão**

| Permissão | Justificativa (colar) |
|---|---|
| `activeTab` | Ler a aba atual somente quando o usuário clica no ícone, usa o atalho ou o menu de contexto para salvá-la. |
| `scripting` | Executar, na aba escolhida pelo usuário, o código empacotado que extrai o texto legível, metadados, imagens e blocos de código da página para salvá-los. Nenhum código é baixado. |
| `storage` | Guardar no navegador as opções, a lista de sites excluídos, a chave de conexão e a fila de envio. |
| `unlimitedStorage` | A fila offline guarda capturas completas (texto e print) enquanto o usuário está sem conexão; o limite padrão é pequeno para isso. |
| `contextMenus` | Oferecer "Salvar no LinkBase" no clique direito para página, trecho selecionado, link e imagem. |
| `sidePanel` | Painel lateral para buscar na biblioteca do usuário sem sair da página. |
| `alarms` | Reenviar a fila offline a cada 5 minutos quando a conexão voltar, mesmo com o popup fechado. |
| Acesso a `linkbaseapp.netlify.app` | Único servidor com que a extensão fala: envia as capturas e consulta a biblioteca do usuário. |
| `tabs` (opcional) | Pedida só quando o usuário liga o selo "já salvo" ou usa "Salvar todas as abas desta janela": precisa dos endereços das abas. Sem ela a extensão não vê endereços de outras abas. |
| Hosts `https://*/*` e `http://*/*` (opcionais) | Pedidos sob demanda, por origem, quando o usuário clica em "Ler conteúdo incorporado" para incluir um iframe de outro domínio na captura. Nunca concedidos antecipadamente. |

**Código remoto:** não uso código remoto.

**Uso de dados — marcar:**

| Categoria | Marcar | Por quê |
|---|---|---|
| Informações de autenticação | Sim | Chave de conexão (token) guardada no navegador |
| Histórico da Web | Sim | Endereço das páginas salvas; com o selo ligado, endereço de cada página aberta |
| Conteúdo do site | Sim | Texto, imagens, vídeos e código da página salva |
| Informações de identificação pessoal | Sim (cautela) | E-mail da conta, exibido nas opções; o conteúdo salvo pode conter dados pessoais |
| Saúde, finanças, comunicações pessoais, localização, atividade do usuário | Não | A extensão não coleta |

**Certificações (as três):** os dados não são vendidos nem transferidos a terceiros fora dos usos aprovados; não são usados para fins alheios à finalidade única; não são usados para crédito ou empréstimo. Declaração de uso limitado coerente com `/privacidade`.

## Aba Acesso para teste (revisor)
Com o cadastro aberto, toda conta nova confirma o e-mail e o convite é ignorado (o revisor não teria como confirmar). Crie você mesmo a conta de revisão:

1. Cadastre `revisor@seudominio` (uma caixa que você controla, ex.: alias do `SUPPORT_EMAIL`) com senha forte, pelo cadastro normal.
2. Abra o e-mail de confirmação e clique no link.
3. Colar na loja: e-mail, senha, e o roteiro:

```
1. Entre em https://linkbaseapp.netlify.app com a conta acima.
2. Abra Extensão (menu) e clique em "Conectar extensão" (a extensão está instalada).
3. Abra qualquer página pública (ex.: https://developer.chrome.com), clique no ícone do LinkBase e em "Salvar no LinkBase".
4. Clique em "Abrir ficha": a ficha mostra o texto lido e a captura.
5. Opções da extensão: lista de sites excluídos e o selo "já salvo" (desligado).
```

## Depois da aprovação (o ID muda)
A loja atribui um ID novo, diferente do de modo desenvolvedor. A página `/extensao` fala com a extensão por ID, então:

1. No Netlify: `NEXT_PUBLIC_EXT_STORE_ID=<Item ID>` e `NEXT_PUBLIC_EXT_STORE_URL=<link da loja>`; refazer o deploy.
2. A página passa a tentar os dois IDs (loja e desenvolvedor) e mostra "Instalar na Chrome Web Store" no passo 1.
3. Conferir com a extensão da loja: conectar pela página e salvar uma aba.

## Atualizações e risco de revisão
- Subir versão em `extension/manifest.json` e gerar o pacote de novo. Mudança de permissões ou de coleta reinicia a revisão e pode desativar a extensão para os usuários até aceitarem.
- Pontos que costumam alongar a revisão: permissão de hosts amplos (mitigada por serem opcionais e justificadas), `scripting` e o selo que lê endereços. A política de privacidade já os descreve. Em 01/07/2026 a loja atualizou a política de dados do usuário (uso e divulgação limitados); a declaração acima segue esse texto, mas confira o texto atual no painel antes de enviar.
