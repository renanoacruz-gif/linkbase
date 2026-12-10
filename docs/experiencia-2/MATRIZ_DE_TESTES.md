# MATRIZ DE TESTES — o que foi e o que NÃO foi testado

## Resoluções (Chrome, baseline)
| Resolução | Telas capturadas | axe | Lighthouse |
|---|---|---|---|
| 320×568, 360×800, 430×932 | 27 | — | — |
| 390×844 | 27 | 26 telas | 7 telas (perfil mobile) |
| 768×1024, 1024×768, 1440×900, 1920×1080 | 27 | — | — |
| 1366×768 | 27 | 26 telas | 7 telas (perfil desktop) |
| 2560×1080 | 27 | — | — |

## Navegadores / ambientes
| Ambiente | Estado |
|---|---|
| Chrome (Linux, headless, v do sistema) | **Testado** |
| Edge, Firefox, Safari | **NÃO testado** — `playwright install` bloqueado pelo proxy do ambiente (403 em cdn.playwright.dev); sem Edge/Safari |
| Android Chrome, iOS Safari | **NÃO testado** (só emulação de viewport/toque no Chrome desktop) |
| PWA instalado | **NÃO testado** (manifest e SW analisados por leitura/GET) |
| Produção (getlinkbase.app) | **NÃO testado** (sandbox sem acesso ao domínio) |

## Jornadas
| Jornada | Cobertura |
|---|---|
| Fluxo lista de espera → convite → cadastro → primeiro uso | Testada localmente (rodada anterior), sem envio real de e-mail/WhatsApp |
| Capturar / organizar / reencontrar / reutilizar | Suíte e2e existente: 17/18 passam; 1 flaky conhecido ("sair apaga o espelho local"); jornadas não repetidas manualmente nesta auditoria |
| Mobile: salvar sem classificar | Funciona (botão + / link colado salva e entra "Na fila") — validação visual; sem teste de dispositivo real |
| Biblioteca grande (≥1.000/≥5.000) | **NÃO testado**; achados BE-01/BE-02 vêm de leitura de código |
| Leitor de tela, teclado ponta a ponta, zoom 200–400 % | **NÃO testado** |
| Personas (visitante, novo, recorrente, grande biblioteca, pouco técnico, só celular, avançado) | Cobertas parcialmente por telas/viewports; sem sessão com usuários reais |

## Suítes automatizadas existentes
`tests/e2e.spec.ts`, `ux-telas.spec.ts`, `ux-conexao.spec.ts` (Playwright) e dezenas de specs de API (`tests/*.spec.ts`). A CI executa apenas parte; `ux-telas.spec.ts` não roda na CI (descoberto na rodada anterior).


## Atualização Etapa 2
Biblioteca grande (199 a 10.000) e sync (4.999 a 12.000) **testadas** com dados sintéticos; fila offline, troca de conta e sessão expirada testadas; CLS e a11y com testes automatizados. Detalhes e lacunas: `ETAPA2_RELATORIO.md` §6–7.
