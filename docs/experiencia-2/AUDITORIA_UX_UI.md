# AUDITORIA UX/UI — LinkBase Experience & Quality 2.0 (Etapa 1)

Orquestração: SAGE (coordenação, UX/UI, desktop, mobile, QA, acessibilidade) + 2 agentes de leitura de código (Security & Privacy; Backend/Performance/PWA). Nenhum código de produto foi alterado nesta etapa. Identidade visual: ver IDENTIDADE_VISUAL_PRESERVADA.md.

## 1. Método e limites
Baseline em execução real (Playwright + Chrome, build de produção, banco limpo com 164 itens de teste): 270 capturas, axe-core, Lighthouse. Achados de código foram classificados **[C]** (confirmado por leitura, com arquivo:linha) ou **[H]** (hipótese). Limites declarados em MATRIZ_DE_TESTES.md (um único navegador, sem dispositivo real, sem produção, sem biblioteca grande). Conteúdo armazenado por usuários não foi executado.

## 2. Diagnóstico geral
- **Pontos fortes**: sem overflow horizontal de 320 a 2560 px; navegação consagrada (barra lateral no desktop, barra inferior no celular, ⌘K); salvar sem classificar funciona em um gesto; estados offline/lentidão/plano explicados em linguagem clara; A11y Lighthouse 98–100; isolamento entre contas, SSRF e permissões da extensão sem falhas; bundle enxuto.
- **Riscos principais**: (1) escala — Biblioteca trava em 200 itens e sync em 5.000 [C]; (2) perda de edição offline [C]; (3) salto de layout na Início mobile (CLS 0,375) [V]; (4) rótulos acessíveis e landmarks incompletos [V]; (5) desempenho mobile do Mapa e da Início sob CPU emulada [V]; (6) privacidade/PWA: dados locais sobrevivem à sessão expirada [C].

## 3. Achados de UX/UI (todos [V], com evidência em `EVIDENCIAS_ANTES_DEPOIS/antes/`)
| ID | Tela · dispositivo | Evidência | Reprodução | Atual | Esperado | Impacto | Sev. | Esf. | Solução | Aceite |
|---|---|---|---|---|---|---|---|---|---|---|
| UX-01 | Início · 390×844 e 1366×768 | Lighthouse CLS 0,375 / 0,145; `inicio_390x844.jpg` | Abrir `/` logado com itens parados >1 mês | A lista "Adicionados recentemente" desce quando "Revisão da semana" chega | Espaço reservado; sem salto | Perde-se o ponto de leitura/toque | P1 | P | Esqueleto de altura estável em `RescueCard` | CLS ≤0,1 |
| UX-02 | Configurações · todos | axe `select-name` crítico | Abrir Configurações › Processamento | `<select>` sem nome acessível | Nome falado pelo leitor de tela | Barreira para cego | P2 | P | `aria-label` | axe sem crítico |
| UX-04 | Buscar, Mapa, Compartilhar | axe `page-has-heading-one` | Abrir as 3 rotas | sem h1 | 1 h1 (pode ser `.sr`) | Navegação por títulos | P2 | P | h1 | axe limpo |
| UX-05 | Global | axe `label-content-name-mismatch` ×38 | Ativar fala por voz "clicar LinkBase" | `aria-label` ≠ texto visível | rótulo contém o texto visível | Comando de voz falha (WCAG 2.5.3) | P2 | P | alinhar `aria-label` | axe 0 |
| UX-06 | Caixa de entrada e Importar · 390 px | `m2.jpg` (entrada: "Dup…", importar: "CSV" cortados) | Abrir as telas a 390 px | abas cortadas sem indício | indício de rolagem (como Configurações) | Funções ficam escondidas (Hick/descoberta) | P2 | P | reaproveitar máscara existente | corte sinalizado 320–430 |
| UX-07 | Buscar · 390 px | `m1.jpg` | idem | filtro "Tipo" cortado; placeholder truncado | caber ou rolar com indício | Filtro pouco descobrível | P3 | P | quebrar linha/encurtar placeholder | sem corte |
| UX-08 | Início · 2560×1080 | `inicio_2560x1080.jpg` | abrir em ultrawide | conteúdo ocupa a metade esquerda | composição centralizada/uso do espaço | Desperdício de área | P3 | P | limite de largura centralizado | sem metade vazia |
| UX-09 | Caixa de entrada · mobile | axe `target-size` ×28 | abrir `/entrada` | linhas `.rel` com 21 px | ≥24 px (WCAG 2.5.8) | erro de toque | P3 | P | `min-height` | axe 0 |
Demais itens de acessibilidade/estrutura: ver BACKLOG (A11Y-LP, UX-03).

## 4. Princípios aplicados
Lei de Jakob: padrões mantidos (barra inferior, ⌘K, mestre-detalhe) — **nenhum desvio de padrão encontrado**; as abas rolantes sem indício (UX-06) são o único ponto onde o elemento não se comporta como o usuário espera. Fitts: botão flutuante no polegar, alvos ≥36 px (exceto UX-09). Hick: Início concentra 6 blocos; "Revisão da semana" ocupa a dobra em mobile antes da lista — avaliar após UX-01 se deve ser recolhível (proposta, não implementada). Miller/carga cognitiva: Configurações já usa divulgação progressiva (seções recolhidas em celular).

## 5. Segurança e privacidade (agente Security & Privacy; leitura de código)
Sem P0. **Confirmado**: SEC-01…SEC-11 (ver BACKLOG). **Hipóteses a verificar com acesso à produção**: SEC-H1 (IP real atrás da Cloudflare — risco de lockout global de login), SEC-H2 (APP_URL/flag Secure), SEC-H3 (extensão envia URL completa, incluindo fragmentos com tokens), SEC-H4 (caches após sessão expirada), SEC-H5 (sessão de 60 dias, admin sem 2º fator). Pontos verificados e aprovados: filtro por `user_id` em todas as consultas auditadas, SSRF com revalidação de redirecionamento e bloqueio de IP privado, token na URL recusado, permissões mínimas da extensão, política de privacidade coerente com o código (exceto menção a imagens de terceiros, SEC-10).

## 6. Backend / PWA (agente Backend & PWA; leitura de código)
Ver BE-01…BE-09, PERF-01…PERF-06, PWA-01…PWA-07 no BACKLOG. Observação de arquitetura: produção roda em Worker + Container único com fila que só avança com app aberto + cron 4×/dia (INPROCESS_WORKER=false).

## 7. Próximo passo proposto (Etapa 2 — requer sua autorização para começar)
Lotes pequenos, um commit cada, com teste: (1) UX-01 + UX-02 + UX-04 + UX-05 + A11Y-LP (só front, sem regra de negócio); (2) BE-01 + BE-03 + BE-02 (paginação e fila offline); (3) UX-06/07/09/03; depois PERF-A/B. Itens marcados "Aprovação: Sim" no backlog ficam parados até sua decisão. Nada será mesclado ou implantado sem seu "pode mergear".
