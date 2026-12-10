# DESIGN SYSTEM ATUAL (como está no código)

Arquivo único `src/app/globals.css` (619 linhas) + `src/app/conheca/landing.css` (landings) + `src/app/office/office.css`. Tokens em variáveis CSS (ver IDENTIDADE_VISUAL_PRESERVADA.md).

## Breakpoints / modos
`max-width: 767px` celular (`.m-only`, barra inferior `.tabbar`, `.fab`) · `min-width: 768px` tablet/desktop (`.d-only`, barra lateral; trilho `--rail 68px` até 1023 px) · `max-width: 899px/1023/1279` ajustes do mestre-detalhe · `min-width: 2200px` tela larga · `767px + landscape` · `pointer: coarse` (alvos maiores) · `prefers-color-scheme`, `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more`, `print`.

## Componentes recorrentes
| Classe | Uso |
|---|---|
| `.btn` (+ `.primary`, `.ghost`, `.sm`, `.icon`) | botão em pílula, `min-height: 36px` |
| `.chip`, `.seg` | filtros / segmentados (`.chips.scroll` com máscara de fade só em Configurações) |
| `.input/.select/.textarea` | campos, `min-height: 40px` |
| `.panel`, `.list`, `.mini`, `.section-head` | blocos e linhas |
| `.setting` | linha de configuração (rótulo + controle) |
| `.island`, `.card3`, `.drawer` | cartão do fichário (Início) |
| `.callno`, `.seal` | número de chamada e selo (assinatura da marca) |
| `.skeleton`, `.spinner`, `.offline-bar` | estados de carga/offline |
| `.tabbar`, `.fab`, `.toolbar`, `.side`, `.nav` | navegação |
| `:focus-visible` | contorno 2 px `--hl` (global) |

## Lacunas observadas (sem mudar visual)
Sem padrão único de abas roláveis (apenas Configurações sinaliza o corte); sem estado de erro padrão em listas (PERF-03); landmarks inconsistentes em páginas fora do `Shell`; classes de landing paralelas (`.lp`) à do app.
