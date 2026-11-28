# Captura por compartilhamento

Como o LinkBase recebe links do menu de compartilhamento do celular. Branch `feat/share-capture`.
Nada publicado: o deploy em lote de 30/11 é um bloqueador P0 em aberto.

## 1. Diagnóstico da arquitetura existente

| Camada | Efetivo no repositório |
|---|---|
| Stack | Next.js 16 (App Router), React 19, TypeScript estrito, Postgres via `postgres` em `src/server/db.ts`, Playwright para e2e. |
| API | Não há route handlers por arquivo. Um despachante único em `src/server/routes.ts` resolve rota, autenticação, escopo de token e `Origin` antes de chamar o handler. |
| Manifesto | `public/manifest.webmanifest`. Já declarava `share_target`, por GET. |
| Service worker | `scripts/sw.template.js`, com `__VERSION__` substituído no build. Pré-cacheia uma lista fixa de rotas. |
| Cache | Rede-primeiro em navegação, com cache como rede de segurança; `lb-static-v1` para assets, `lb-fonts-v1` para fontes. `/api/` nunca é cacheado. Páginas com `x-lb-public` (a apresentação servida em `/`) não entram no cache. |
| Rotas e redirects | `src/proxy.ts`: visitante em `/` é reescrito para `/conheca`; rota do app sem sessão vira `302` para `/login?next=<rota+query>`. |
| Sessão | Cookie `lb_session`, sha256 na tabela `sessions`. Token `lbx_` com escopos `captura` e `analise`, sha256 em `api_tokens`. Token na query string é recusado com 400 em qualquer rota. |
| Cadastro de links | `POST /api/items` → `parseFreeText` → `createEntries` → `enqueue` → `processQueue`. Metadados e IA já eram assíncronos. |
| Normalização | `normalizeUrl` em `src/lib/text.ts`. Gera **somente a chave de duplicidade** (`items.url_normalized`); `items.url` guarda o endereço original intacto. |
| Deduplicação | Por `url_normalized` dentro do usuário, por `client_id` e, para itens sem URL, por título normalizado. |
| Metadados | `src/server/pipeline.ts` com o leitor protegido de `src/server/fetcher.ts`. |
| IA | BYOK, desligada por padrão. |
| Banco | Neon. `user_id` em toda consulta. |
| Offline | IndexedDB em `src/client/idb.ts` (espelho + fila `outbox`), `flushOutbox` no evento `online`. |
| Testes | 7 suítes Playwright, cada uma com o seu conjunto de variáveis de ambiente (ver `docs/TESTES.md`). |

### Pendências de segurança encontradas na auditoria

| # | Achado | Gravidade | Situação |
|---|---|---|---|
| S1 | A fila offline não guardava a conta de origem, e sair só apagava o espelho de itens. Referência enfileirada pela conta A era enviada para a conta B que entrasse depois no mesmo navegador. A sessão expira sozinha, sem ninguém clicar em sair, então limpar no logout não resolveria. | Alta, anterior a este trabalho | **Corrigido** (commit `f0c12a7`) |
| S2 | Nenhuma expiração para operações pendentes: uma alteração enfileirada meses antes dispararia num evento `online` qualquer. | Média | **Corrigido** (commit `f0c12a7`) |
| S3 | Espelhos de coleções, projetos e prompts sobreviviam ao logout. | Média | **Corrigido** (commit `f0c12a7`) |
| S4 | O endereço compartilhado passava pela barra de endereços, entrando no histórico, no log de acesso e no cabeçalho `Referer`. | Média | **Corrigido** (commits `2524ae7`, `3fbb9a1`) |

### Bloqueadores P0 respeitados

O roadmap vigente tem como P0 "deploy único em lote em 30/11, confirmando `commit_ref`". Nenhuma alteração desta entrega foi publicada; tudo está em branch. Os P0 de infraestrutura (A1/A2, backup externo) não dependem deste trabalho e não foram tocados.

## 2. Decisão arquitetural e alternativas descartadas

**Decisão.** Um serviço de recebimento (`src/server/share.ts`) com um contrato só, servindo quatro canais de entrada. O Web Share Target entrega por POST, interceptado pelo service worker. O iOS entra por atalho que abre a tela de captura, sem credencial guardada.

| Alternativa | Por que foi descartada |
|---|---|
| Manter o `share_target` por GET | Funcionava, mas põe o endereço compartilhado na barra de endereços: histórico, log de acesso e `Referer`. O POST resolve os três. |
| POST atendido por um endpoint do servidor, com redirect 303 | Exigiria devolver os dados ao cliente de alguma forma — query string (o problema de novo) ou sessão no servidor (estado novo). O service worker resolve sem nenhum dos dois, e funciona com o app fechado. |
| Lógica de recebimento dentro da rota | Impediria reúso pelo caminho do service worker e por um futuro cliente nativo, e deixaria a validação espalhada. |
| Atalho do iPhone chamando a API com token | Economiza um toque, mas obriga uma chave permanente escrita dentro do atalho, no aparelho. Recusado pela spec e pelo bom senso. Se virar necessidade, o caminho é chave de validade curta renovada pelo app. |
| Salvar direto, sem tela de confirmação | Era o comportamento anterior. Tira do usuário a coleção, a anotação e o aviso de duplicata. Com o botão recebendo foco ao abrir, continua sendo um toque. |
| Bloquear endereço de rede interna na captura | Seria teatro: a captura não busca a página. Quem busca é o `fetcher`, que já bloqueia. E quebraria quem salva ferramenta de rede local de propósito. |

## 3. Fluxo de recebimento

```
Instagram · Safari · Chrome · YouTube · WhatsApp · Threads · LinkedIn
          │                    │                      │
   Android: menu       iPhone: atalho          Computador:
   Compartilhar        "Salvar no LinkBase"    extensão / bookmarklet
          │                    │                      │
          ▼                    ▼                      ▼
   POST multipart       GET /compartilhar       POST /api/capture
   /compartilhar        #via=atalho&url=…       (token lbx_, escopo captura)
          │                    │                      │
          ▼                    │                      │
  ┌─────────────────┐          │                      │
  │ service worker  │ guarda em cache               │
  │ (app fechado    │ lb-share-v1 ─┐                  │
  │  também)        │              │                  │
  └─────────────────┘              │                  │
          │ 303                    │                  │
          ▼                        ▼                  │
   ┌──────────────────────────────────────┐           │
   │  /compartilhar — tela de captura     │           │
   │  alvo · origem · duplicata · coleção │           │
   │  anotação · [Salvar referência]      │           │
   └──────────────────────────────────────┘           │
          │ sem sessão → /login?next=… e volta        │
          ▼                                            │
   POST /api/capture/share  ◄───────────────────────────┘
          │  (cookie de sessão ou token lbx_)
          ▼
   receiveShare(userId, input)        sem rede → fila local
   ├─ shareEntries: extrai URLs do texto,              (presa à conta,
   │  valida protocolo, monta client_id                 vence em 14 dias)
   ├─ createEntries: deduplica por conta
   └─ onCreated → enqueue  ──►  processQueue (fora da resposta)
          │                           │
          ▼                           ▼
   confirmação imediata        leitura da página pelo fetcher
   "Salvo como #42"            protegido + análise opcional por IA
```

A confirmação ao usuário **não** espera metadados nem IA: `createEntries` grava, `onCreated` enfileira, a resposta sai.

## 4. Arquivos alterados

| Arquivo | Alteração |
|---|---|
| `src/server/share.ts` | **Novo.** Serviço de recebimento: contrato, extração, validação, resultado. |
| `src/server/routes.ts` | `POST /api/capture/share` como casca fina; `GET /api/sync` passa a devolver `account`. |
| `src/app/(app)/compartilhar/page.tsx` | Tela de captura; leitura em três caminhos (cache do SW, fragmento, query). |
| `src/app/(app)/atalho/page.tsx` | **Novo.** Instruções do atalho, sem chave guardada. |
| `src/app/(app)/configuracoes/page.tsx` | Android e iPhone em linhas separadas; sair chama `limparLocal()`. |
| `src/client/sync.ts` | `shareCapture`, `contaLocal`, `limparLocal`; fila presa à conta e com validade. |
| `src/components/Shell.tsx` | Título da rota `/atalho`. |
| `src/app/globals.css` | Estilos da tela de captura. |
| `public/manifest.webmanifest` | `share_target` por POST com `multipart/form-data`. |
| `scripts/sw.template.js` | Interceptação do POST, cache `lb-share-v1`, `/atalho` no pré-cache. |
| `tests/share.spec.ts` | **Novo.** 21 casos. |
| `tests/e2e.spec.ts` | Um caso ajustado: a tela não salva mais sozinha. |

## 5. Contratos e interfaces

### `receiveShare(userId, input, onCreated?)`

```ts
type ShareChannel = "compartilhar" | "atalho" | "extensao" | "manual" | "api";

type ShareInput = {
  url?: unknown;        // validados dentro do serviço: vêm de apps externos
  text?: unknown;
  title?: unknown;
  note?: unknown;
  collectionId?: string | null;
  channel: ShareChannel;
  idempotencyKey?: string | null;
  receivedAt?: Date | null;
};

type ShareOutcome = {
  ok: true; saved: number; duplicates: number; invalid: string[]; blocked: string[];
  item: { id: string; seq: number; title: string | null; url: string | null; duplicate: boolean } | null;
  message: string;      // frase pronta para notificação e confirmação
  app_url: string;
};
```

`userId` é parâmetro posicional e vem sempre de `ctx.user`, resolvido pela sessão validada ou pelo token. Nenhum campo do contrato alcança a identidade.

### `POST /api/capture/share`

Aceita cookie de sessão ou `Authorization: Bearer lbx_…` com escopo `captura`. Corpo: `url`, `text`, `title`, `note`, `collection_id`, `channel`, `received_at`, `client_id`. Cabeçalho `Idempotency-Key` tem precedência sobre `client_id`. Respostas: `201` quando criou, `200` quando era duplicata ou não havia endereço, `400` em entrada inválida, `401` sem sessão, `403` fora do escopo, `429` no limite, `402` no limite do plano.

### Payload do service worker

Cache `lb-share-v1`, chave `/__compartilhado`, JSON `{ url, text, title, received_at }`. A tela consome e apaga na leitura.

## 6. Relatório de segurança

| Vetor | Tratamento | Evidência |
|---|---|---|
| SSRF | A captura não busca a página. `assertSafeUrl` valida protocolo, credenciais embutidas e porta; o leitor usa `safeLookup` e recusa qualquer resolução que caia em rede privada. | Teste 11 |
| DNS rebinding | `safeLookup` é instalado como `connect.lookup` do agente undici: a conexão é feita no endereço já aprovado, não há segunda resolução entre a checagem e o socket. Cada salto de redirecionamento passa por `assertSafeUrl` e abre conexão nova pelo mesmo agente. | Teste 11 + revisão de `fetcher.ts` |
| XSS | O conteúdo nunca é interpretado como HTML; React escapa. `javascript:` e `data:` são recusados na validação de protocolo. | Teste 7 |
| CSRF | O despachante compara `Origin` com o host em todo método que não seja GET/HEAD quando não há token. O POST do share target é atendido pelo service worker na mesma origem e não chega ao servidor. | Já existente |
| IDOR e isolamento | `user_id` em toda consulta. O mesmo endereço em duas contas gera dois registros. | Testes 9 e 18 |
| Injeção de dados | Consultas parametrizadas; `channel` só aceita valor da lista. | Teste 19 |
| Replay | `Idempotency-Key` por endereço. | Teste 6 |
| Rate limiting | `share:<conta>` 60 por 5 min, além dos limites de `ingest` e de login por IP. | Teste 21 |
| URLs maliciosas | Só http e https entram. Script e instalador continuam guardados como texto, nunca executados. | Teste 7 |
| Redirecionamentos | Nunca seguidos na captura; revalidados salto a salto no pipeline. | `fetcher.ts` |
| Vazamento de token | Token na query é recusado com 400. O atalho não guarda chave nenhuma. | Testes 10 e 17 |
| Dados sensíveis em log | O despachante loga só o erro. Com o POST do share target, o endereço compartilhado não aparece em log de acesso nem em `Referer`. | Testes 15 e 16 |
| Fila offline presa à sessão | Cada operação carrega a conta; envio descarta o que é de outra; troca de conta e saída limpam os espelhos. | Teste 18 |
| Expiração de pendências | Operação com mais de 14 dias é descartada com aviso. | `sync.ts` |

## 7. Matriz de testes e evidências

### Automatizado — testado e aprovado

`tests/share.spec.ts`, 21 casos, banco novo, `ALLOW_SIGNUP=false`, `LB_UNSAFE_ALLOW_PRIVATE_NETWORK=false`.

| # | Caso |
|---|---|
| 1 | Endereço direto cria a referência |
| 2 | Endereço dentro do texto + anotação |
| 3 | Texto com vários endereços |
| 4 | Texto sem endereço vira nota |
| 5 | Duplicata, inclusive com `utm_source` e `igshid` |
| 6 | Idempotência pela chave |
| 7 | `javascript:`, `data:`, `ftp:`, texto solto, corpo vazio |
| 8 | Sem sessão: 401 na API; a tela preserva o compartilhado no desvio ao login |
| 9 | Isolamento entre contas |
| 10 | Token: escopo, só no cabeçalho, revogação |
| 11 | Rede interna salva e nunca lida |
| 12 | Tela: alvo, origem, anotação, confirmação, duplicata |
| 13 | Sem conexão entra na fila e sobe sozinha |
| 14 | Manifesto declara POST com `multipart/form-data` |
| 15 | Service worker atende o POST e o cache é consumido |
| 16 | Fragmento não chega ao servidor e sai da barra |
| 17 | Página do atalho não oferece nem gera chave |
| 18 | Fila presa à conta e apagada ao sair |
| 19 | Canal e data de recebimento gravados; canal desconhecido recusado |
| 20 | URL original preservada com `t=`; `utm_source` só na chave |
| 21 | Limite de requisições |

Sem regressão: e2e 18/18, extensão 7/7, acesso 7/7, planos 6/6, cadastro 10/10, assistente 12/12.

### Dependente de dispositivo físico — não testado

Nenhum simulador reproduz a folha de compartilhamento de um app de terceiro. O que os testes cobrem é o **formato de payload** que cada um envia, não o ato de compartilhar.

| App | Plataforma | Status | O que verificar |
|---|---|---|---|
| Instagram | Android | Dependente de dispositivo físico | URL vem em `text`; a tela deve achar o endereço |
| Instagram | iOS | Dependente de dispositivo físico | Atalho aparece na folha; abre com o endereço |
| Safari | iOS | Dependente de dispositivo físico | Atalho recebe URL e título |
| Chrome | Android | Dependente de dispositivo físico | `url` + `title` preenchidos |
| WhatsApp | Android | Dependente de dispositivo físico | Mensagem com várias URLs vira várias fichas |
| WhatsApp | iOS | Dependente de dispositivo físico | Texto longo no fragmento |
| YouTube | Android e iOS | Dependente de dispositivo físico | `text` com título e URL em linhas |
| LinkedIn | Android e iOS | Dependente de dispositivo físico | Varia por versão: `url` ou `text` |
| Threads | Android e iOS | Dependente de dispositivo físico | URL em `text` |

### Dependente de aprovação

Publicação (bloqueador P0 de 30/11) e qualquer passo de loja ou Capacitor.

## 8. Procedimento de rollback

Nada foi publicado, então o rollback hoje é não publicar. Depois da publicação:

1. **Reverter o lote inteiro.** `git revert --no-commit d9601bc..HEAD && git commit` na `main` e publicar. Sem migração de banco nesta entrega: não há schema a desfazer.
2. **Reverter só o share target por POST**, mantendo o resto: trocar `"method": "POST"` por `"method": "GET"` no manifesto, remover `enctype`, e apagar o bloco `guardarCompartilhado` de `scripts/sw.template.js`. A tela continua lendo query string, que é o caminho 3. O service worker antigo é substituído na próxima visita porque a versão muda no build.
3. **Reverter só a correção da fila offline**: `git revert f0c12a7`. Não recomendado — reabre o vazamento entre contas.
4. **Dado criado no período**: itens capturados continuam válidos depois de qualquer reversão. `items.source` guarda o canal, então é possível listá-los com `select seq, url, added_at from items where source in ('compartilhar','atalho')`.
5. **Cache do service worker**: um `lb-share-v1` com payload pendente é inofensivo. Para limpar, o botão de apagar dados locais em Configurações já cobre.

## 9. Pendências e riscos

| # | Pendência | Risco |
|---|---|---|
| 1 | Publicar no lote de 30/11 | Nenhum caminho novo existe para o usuário até lá |
| 2 | Homologar nos nove pares app/plataforma da matriz | Algum app pode mandar o conteúdo num formato não previsto. Mitigação: a tela mostra o que recebeu antes de salvar, então a falha é visível e não silenciosa |
| 3 | iOS depende de o usuário montar o atalho | Atrito real; quatro passos. Medir quantos concluem |
| 4 | Android exige o PWA instalado | Quem usa pelo navegador não tem o caminho |
| 5 | Fragmento ainda entra no histórico local do Safari | Documentado na página do atalho |
| 6 | `received_at` vem do cliente | Um cliente malicioso pode datar no passado e mexer na ordenação da própria biblioteca. Sem efeito em outras contas |
| 7 | Capacitor não implementado | É P2 e depende de aprovação |

## 10. Plano de evolução para Capacitor (P2, não implementado)

| Item | Situação e requisito |
|---|---|
| Compatibilidade da stack | **O ponto crítico.** O LinkBase é Next.js com renderização no servidor, sem `output: "export"`. Capacitor não empacotaria o frontend: apontaria `server.url` para o servidor remoto. O binário vira casca com WebView, o que cruza com a diretriz 4.2 da App Store. O que justifica o app é justamente a Share Extension, o cache offline e as notificações |
| Dependências | `@capacitor/core`, `@capacitor/cli`, `@capacitor/ios`, `@capacitor/android`. Capacitor 8 (dez/2025) adota Swift Package Manager por padrão no iOS |
| macOS e Xcode | Capacitor 8 exige Xcode 26 ou superior e alvo iOS 15. Desde 28/04/2026 todo envio à App Store precisa ser compilado com Xcode 26 e o SDK do iOS 26. A partir do iOS 27, app compilado contra o SDK mais novo precisa adotar *scenes* |
| Android SDK | Android Studio Otter (2025.2.1) ou mais novo, Java 21, Kotlin 2.2.20, Node 22+ |
| Autenticação nativa | A Share Extension roda em processo próprio e **não enxerga o cookie do WebView**. Para salvar sem abrir o app, precisa de credencial no Keychain com `kSecAttrAccessGroup` no App Group, gravada pelo app no login e apagada na saída |
| Share Extension em Swift | Target separado no Xcode. `ShareViewController` lê `extensionContext?.inputItems`, percorre os `NSItemProvider` de cada `NSExtensionItem` e encerra com `extensionContext?.completeRequest(returningItems:)` |
| `NSItemProvider` | `hasItemConformingToTypeIdentifier(UTType.url.identifier)` para o link; `UTType.plainText.identifier` para o texto, que é o caso de Instagram e WhatsApp. Carregar com `loadItem(forTypeIdentifier:)` e tratar `URL` e `String` separadamente |
| Regras de ativação | `NSExtensionActivationRule` com `NSExtensionActivationSupportsWebURLWithMaxCount = 1` e `NSExtensionActivationSupportsTextWithMaxCount = 1`. Evitar `TRUEPREDICATE`, que faz o app aparecer em compartilhamentos que ele não trata |
| App Groups | `group.app.linkbase` nos *entitlements* do app e da extensão. Contêiner compartilhado via `FileManager.containerURL(forSecurityApplicationGroupIdentifier:)` |
| Fila persistente | **A peça central do desenho.** A extensão grava a referência num arquivo JSON no contêiner do App Group e encerra. Não tenta rede nem abrir o app. O app, ao abrir, lê a fila, mostra a confirmação e chama `POST /api/capture/share` — é por isso que o endpoint já nasceu com `Idempotency-Key` e `received_at`: a captura pode ser confirmada dias depois e manter a data real |
| Não abrir o app pela extensão | `UIApplication.shared` é indisponível em app extension, e as voltas conhecidas (responder cadeia até achar `openURL`) usam API privada e quebram em revisão. O desenho acima não depende disso |
| Android `ACTION_SEND` | `intent-filter` com `ACTION_SEND` e `text/plain` na `MainActivity`. Ler `Intent.EXTRA_TEXT` e `EXTRA_SUBJECT` em `onCreate` (cold start) **e** em `onNewIntent` (warm start) — esquecer o segundo é o erro clássico: o app já aberto ignora o compartilhamento |
| Cold e warm start | iOS: a fila do App Group cobre os dois, porque não há dependência de o app estar vivo. Android: os dois pontos de entrada acima, com `launchMode="singleTask"` para não empilhar instâncias |
| Bridge nativo → frontend | Plugin próprio pequeno, com um método `pendentes()` que devolve a fila e um `limpar(ids)`. Evento `shareRecebido` para o caso de o app já estar aberto. O frontend chama no `startSync` |
| Risco de plugin de terceiro | `@capacitor/share` **só envia** — não faz o app aparecer como destino. Plugins de recebimento (`@capgo/capacitor-share-target`, `capacitor-share-extension`) cobrem bem o Android, mas no iOS ainda exigem criar o target à mão, e vários acompanham a versão maior do Capacitor com atraso. Em um app com um único caso de uso, a extensão própria em Swift é menos dependência e menos superfície |
| TestFlight | Conta no Apple Developer Program (US$ 99/ano), build pelo Xcode, grupo interno antes de qualquer revisão |
| App Store | Rótulo de privacidade descrevendo o que a extensão envia, política de privacidade, e resposta preparada à diretriz 4.2 |
| Google Play | Registro de US$ 25, uma vez. Declaração de dados e política de privacidade |

## 11. Proposta incremental de atualização do roadmap

Nenhuma prioridade existente foi alterada. A proposta é de acréscimo, sujeita a aprovação:

| Onde | Acréscimo proposto | Justificativa |
|---|---|---|
| P0 | Nada. | Nenhum achado desta auditoria é P0. S1 é alto mas exige o mesmo navegador e duas contas |
| P1 | Publicar esta entrega no lote de 30/11; homologar os nove pares da matriz; instrumentar `source` para medir a origem das capturas | A captura pelo celular é pré-requisito prático do beta com 10–20 usuários, que já é P1 |
| P2 | Capacitor e Share Extension, **condicionado** à medição | Confirma o que a spec já diz: P2 e aprovação específica. A medição decide se o atrito do atalho justifica o custo |
| P3 | Mantido como está. "iOS" em P3 passa a significar app nativo, não captura pelo celular, que o atalho resolve em P1 | O item de roadmap ficou ambíguo depois desta entrega |

## 12. Resumo executivo

Entregue e testado, em branch, nada publicado: serviço central de recebimento; Web Share Target por POST interceptado pelo service worker; tela de captura com coleção, anotação e aviso de duplicata antes de salvar; atalho do iPhone sem credencial guardada; três correções de segurança na fila offline, sendo uma de vazamento entre contas que existia antes deste trabalho.

21 testes novos, nenhuma regressão nas outras 6 suítes, nenhuma dependência nova, nenhuma migração de banco, custo zero.

Não entregue, por decisão ou por bloqueio: Capacitor e componentes nativos (P2, exigem aprovação); publicação (bloqueador P0 de 30/11); homologação nos aplicativos reais (exige aparelho físico, e simulador não serve de evidência).
