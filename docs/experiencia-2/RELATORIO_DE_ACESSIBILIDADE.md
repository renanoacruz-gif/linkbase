# RELATÓRIO DE ACESSIBILIDADE — baseline

Ferramenta: axe-core (tags wcag2a/2aa/21a/21aa/22aa + best-practice) em 8 telas públicas e 18 logadas, a 390 e 1366 px (dados brutos: `dados/axe.json`). Lighthouse a11y: 98–100. Análise automática cobre ~30–40 % dos critérios WCAG; **não foram testados** leitores de tela (NVDA/VoiceOver/TalkBack), zoom 200–400 %, navegação por teclado ponta a ponta nem alto-contraste forçado — isso consta como pendência, não como aprovado.

## Violações (agregadas)
| Regra axe | Impacto | Nós | Telas | Backlog |
|---|---|---|---|---|
| `select-name` | **crítico** | 1 | /configuracoes | UX-02 |
| `label-content-name-mismatch` (WCAG 2.5.3) | sério | 38 | quase todas (`.brand`, `.searchpill`) | UX-05 |
| `target-size` (WCAG 2.5.8) | sério | 28 | /entrada | UX-09 |
| `color-contrast` (#4f5453 sobre #141617 = 2,35:1) | sério | 2 | /configuracoes › IA | UX-03 |
| `page-has-heading-one` | moderado | 3 telas | /buscar, /mapa, /compartilhar | UX-04 |
| `landmark-one-main`, `region` | moderado | 4 / 75 | /login, /privacidade | A11Y-LP |
| `heading-order` | moderado | 12 | /colecoes, /lp/* | A11Y-LP |
| `landmark-unique` | moderado | 1 | /configuracoes | A11Y-LP |
| `empty-table-header` | menor | 1 | /configuracoes | A11Y-LP |

## O que já está bom (observado)
Link "Pular para o conteúdo"; `:focus-visible` com contorno `--hl` de 2 px; `aria-current` na navegação; `aria-busy` nos esqueletos; `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more` e `pointer: coarse` tratados no CSS; `lang` definido; sem overflow horizontal de 320 a 2560 px.

## Restrição de identidade
O contraste de UX-03 (causa: `opacity: .5` em configuração desabilitada; texto inativo é tecnicamente isento na WCAG 1.4.3, mas deve continuar legível) será tratado por composição (opacidade só no controle, texto em `--muted` já existente), nunca trocando a paleta. Se isso não bastar, o item é documentado e levado ao Renan antes de qualquer mudança de cor.
