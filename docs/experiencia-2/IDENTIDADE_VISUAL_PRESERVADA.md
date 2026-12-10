# IDENTIDADE VISUAL PRESERVADA — baseline protegido

**Regra:** nada deste documento pode ser alterado sem autorização explícita do Renan. Qualquer item do backlog que pareça exigir mudança aqui é só documentado, com alternativa compatível.

## Elementos protegidos (fonte: `src/app/globals.css:1-45`, `src/app/layout.tsx`, `public/`)
| Grupo | Valores baseline |
|---|---|
| Conceito | "Fichário": ficha por referência, número de chamada (ex.: IA·0042), fichas empilhadas em perspectiva no Início. Voz: bibliotecária precisa e calma. |
| Cores institucionais | Lima `--lime/--hl` **#C6FF00** (hover `#D8FF45`); verdes `--deep #0B2A1A`, `--forest #135C3A`, `--emerald #2FA36A`; sobre-acento `--on-accent #070708` |
| Tema escuro (padrão) | `--bg #070708`, `--surface #141617`, `--surface-2 #1A1D1E`, `--sunken #0D0E0F`, `--ink #FFFFFF`, `--ink-2 #D8E6DF`, `--muted #8A918E`, `--hair #252A27`, `--ctl #636A67`; estados `--good #3DBB7C`, `--warn #FFCA58`, `--bad #FF5C70` |
| Tema claro | `--bg #F4F6F4`, `--surface #FFFFFF`, `--ink #0B0F0D`, `--muted #5C6561`, `--hl #135C3A`, `--good #1E7A4C`, `--warn #8A5A00`, `--bad #C62A40` (o claro mantém a mesma identidade) |
| Ilhas escuras | `.island` mantém Black & Lime nos dois temas |
| Tipografia | UI `Helvetica Neue`; rótulos `Lucida Grande`; títulos `Myriad Pro` → `Source Sans 3`; frases `Apple Garamond` → `EB Garamond` (itálico); selos `Chicago` → `Silkscreen`. Fontes web carregadas do Google (`layout.tsx:28-31`). |
| Raios e movimento | `--r-s 8px`, `--r-m 14px`, `--r-l 22px`; `--ease cubic-bezier(.2,.8,.2,1)` |
| Marca | Logo/monograma em `public/icons/favicon.svg`; ícones PWA; OG |
| Metadados PWA | `theme_color` e `background_color` `#070708`; nome "LinkBase — Meu conhecimento, organizado." |

## Impressões digitais (SHA-256, 16 primeiros caracteres)
```
1642d0a34272b85e  public/icons/apple-touch-icon.png
2f4553e2176c0295  public/icons/favicon.svg
30a9cdeb04ea5d65  public/icons/icon-192.png
5e558e2e68daaa58  public/icons/icon-512.png
67c260ee24821451  public/icons/maskable-512.png
065d2563da407e00  public/icons/og.png
07e31ce4325c80df  public/manifest.webmanifest
```
Verificação: `sha256sum public/icons/* public/manifest.webmanifest` deve repetir estes prefixos após cada etapa. Os tokens acima devem permanecer idênticos em `:root` e `:root[data-theme=light]`.

## O que pode mudar (experiência, não identidade)
Espaçamento, hierarquia, estados de carga, rótulos acessíveis, ordem de blocos, tratamento de erro, posição de elementos, uso contextual das cores **já existentes**.
