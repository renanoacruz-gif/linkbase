// Taxonomia compartilhada entre servidor e cliente.

export type Category = { slug: string; label: string; code: string; keywords: string[] };

// keywords: termos sem acento, minúsculos; casam por palavra/expressão no texto normalizado.
export const CATEGORIES: Category[] = [
  { slug: "ia", label: "Inteligência artificial", code: "IA", keywords: ["inteligencia artificial", "ai", "ia", "llm", "gpt", "openai", "gemini", "claude", "chatgpt", "machine learning", "modelo de linguagem", "prompt", "rag", "embedding", "ollama", "huggingface", "hugging face", "agente", "agent", "generative", "generativa", "stable diffusion", "midjourney", "deepseek", "mistral", "llama", "groq", "perplexity"] },
  { slug: "claude-code", label: "Claude Code", code: "CC", keywords: ["claude code", "claude-code", "claude.md", "anthropic cli", "subagent", "subagents", "slash command", "hooks claude"] },
  { slug: "skills-agentes", label: "Skills, agentes e plugins", code: "SK", keywords: ["skill", "skills", "skill.md", "plugin", "plugins", "mcp", "model context protocol", "mcp server", "agentes", "agents", "extension", "extensao", "gpts", "custom gpt", "copilot extension"] },
  { slug: "dev", label: "Desenvolvimento de software", code: "DV", keywords: ["javascript", "typescript", "python", "react", "next.js", "nextjs", "node", "nodejs", "framework", "biblioteca", "library", "sdk", "cli", "devtools", "programacao", "programming", "developer", "desenvolvedor", "codigo", "code", "compiler", "testing", "debug", "flutter", "=expo", "react native", "swift", "kotlin", "rust", "golang", "vite", "svelte", "vue", "tailwind"] },
  { slug: "github", label: "Repositórios GitHub", code: "GH", keywords: ["github", "repositorio", "repository", "repo", "open source", "gitlab"] },
  { slug: "apis", label: "APIs e integrações", code: "AP", keywords: ["api", "apis", "rest", "graphql", "webhook", "webhooks", "integracao", "integration", "sdk", "oauth", "endpoint", "zapier", "make.com", "n8n", "whatsapp api", "stripe"] },
  { slug: "design", label: "UI/UX e design", code: "UX", keywords: ["design", "ui", "ux", "figma", "interface", "layout", "tipografia", "typography", "paleta", "color palette", "design system", "wireframe", "prototipo", "prototype", "icones", "icons", "fonts", "fontes", "dribbble", "behance", "human interface"] },
  { slug: "componentes", label: "Componentes e animações", code: "CA", keywords: ["componentes", "components", "component library", "shadcn", "animacao", "animacoes", "animation", "animations", "framer motion", "motion", "gsap", "three.js", "threejs", "3d", "lottie", "css effects", "microinteracoes", "ui kit"] },
  { slug: "vibe-coding", label: "Vibe coding", code: "VC", keywords: ["vibe coding", "vibecoding", "lovable", "bolt.new", "bolt", "v0", "base44", "cursor", "windsurf", "replit", "no-code", "nocode", "low-code", "lowcode", "ai builder", "app builder"] },
  { slug: "saas", label: "SaaS e oportunidades de negócio", code: "SA", keywords: ["saas", "startup", "micro-saas", "microsaas", "negocio", "business", "monetizacao", "monetization", "receita", "mrr", "pricing", "empreendedorismo", "indie hacker", "indiehacker", "product hunt", "ideia de negocio", "b2b", "b2c"] },
  { slug: "marketing", label: "Marketing, SEO e GEO", code: "MK", keywords: ["marketing", "seo", "geo", "generative engine optimization", "trafego", "anuncios", "ads", "copywriting", "landing page", "conversao", "growth", "email marketing", "redes sociais", "social media", "linkedin", "instagram", "conteudo", "leads", "prospeccao", "crm"] },
  { slug: "automacao", label: "Automação e produtividade", code: "AU", keywords: ["automacao", "automation", "produtividade", "productivity", "workflow", "n8n", "zapier", "make", "atalhos", "shortcuts", "notion", "obsidian", "tarefas", "tasks", "calendario", "raycast", "alfred", "templates", "rpa"] },
  { slug: "infra", label: "Infraestrutura e self-hosting", code: "IN", keywords: ["self-hosted", "self hosted", "selfhosted", "self-hosting", "docker", "docker compose", "kubernetes", "servidor", "server", "vps", "homelab", "deploy", "hosting", "hospedagem", "nginx", "cloudflare", "tunnel", "proxmox", "supabase", "postgres", "database", "banco de dados", "backup", "devops"] },
  { slug: "open-source", label: "Ferramentas open source", code: "OS", keywords: ["open source", "open-source", "codigo aberto", "mit license", "apache-2.0", "gpl", "agpl", "foss", "alternativa gratuita", "free alternative"] },
  { slug: "cursos", label: "Cursos e aprendizado", code: "CU", keywords: ["curso", "cursos", "course", "aula", "aulas", "tutorial", "tutoriais", "aprenda", "learn", "learning", "udemy", "coursera", "alura", "youtube", "workshop", "bootcamp", "guia", "guide", "roadmap", "certificacao"] },
  { slug: "seguranca", label: "Segurança digital", code: "SG", keywords: ["seguranca", "security", "privacidade", "privacy", "senha", "password", "2fa", "autenticacao", "vpn", "criptografia", "encryption", "malware", "phishing", "pentest", "owasp", "vulnerabilidade", "vulnerability", "backup"] },
  { slug: "projetos-pessoais", label: "Projetos pessoais", code: "PP", keywords: ["meu projeto", "projeto pessoal", "side project", "duomente", "editalflash", "roadtrip", "mecanicojusto", "vanpaga", "prumo"] },
  { slug: "financas", label: "Finanças pessoais", code: "FI", keywords: ["financas", "finance", "orcamento", "budget", "investimento", "investimentos", "dinheiro", "dividas", "cartao de credito", "economia domestica", "planilha financeira", "open finance", "pix"] },
  { slug: "relacionamento", label: "Relacionamento e família", code: "RF", keywords: ["relacionamento", "casal", "casamento", "familia", "filhos", "parenting", "namoro", "marriage", "couple"] },
  { slug: "hardware", label: "Hardware e tecnologia", code: "HW", keywords: ["hardware", "notebook", "laptop", "pc", "monitor", "segundo monitor", "tablet", "processador", "ssd", "memoria ram", "gpu", "periferico", "teclado", "mouse", "gadget", "raspberry"] },
  { slug: "veiculos", label: "Veículos", code: "VE", keywords: ["=carro", "=carros", "veiculo", "veiculos", "=moto", "=motos", "mecanica", "mecanico", "automotivo", "oficina", "combustivel", "pneu", "fipe"] },
  { slug: "viagens", label: "Viagens", code: "VI", keywords: ["viagem", "viagens", "travel", "roteiro", "hotel", "passagem", "estrada", "road trip", "turismo", "mapa", "rota"] },
  { slug: "emergencia", label: "Preparação e emergência", code: "EM", keywords: ["emergencia", "emergency", "sobrevivencia", "survival", "primeiros socorros", "kit de emergencia", "prepper", "desastre", "defesa civil"] },
  { slug: "outros", label: "Outros assuntos", code: "OU", keywords: [] },
];

export const CATEGORY_BY_SLUG = Object.fromEntries(CATEGORIES.map((c) => [c.slug, c]));

export const CONTENT_TYPES: Record<string, string> = {
  ferramenta: "Ferramenta",
  aplicativo: "Aplicativo",
  site: "Site",
  github: "Repositório GitHub",
  skill: "Skill / agente / plugin",
  guia: "Guia",
  documentacao: "Documentação",
  artigo: "Artigo",
  video: "Vídeo",
  curso: "Curso",
  pacote: "Pacote",
  extensao: "Extensão",
  api: "API",
  prompt: "Prompt",
  pdf: "PDF / documento",
  nota: "Nota",
};

export const PRICING: Record<string, string> = {
  gratuito: "Gratuito",
  freemium: "Freemium",
  pago: "Pago",
  open_source: "Open source (gratuito)",
  desconhecido: "Desconhecido",
};

export const OPEN_SOURCE: Record<string, string> = { sim: "Sim", nao: "Não", nao_verificado: "Não verificado" };

export const PLATFORMS = ["Web", "Windows", "macOS", "Linux", "iOS", "Android"] as const;
export const INSTALL_METHODS = ["Web", "Docker", "CLI", "npm", "pip", "Homebrew", "Aplicativo", "Extensão", "API", "Self-hosted"] as const;

export const PERSONAL_STATUS: Record<string, string> = {
  salvo: "Salvo",
  quero_estudar: "Quero estudar",
  quero_testar: "Quero testar",
  em_avaliacao: "Em avaliação",
  instalado: "Instalado",
  em_uso: "Em utilização",
  aplicado: "Aplicado em projeto",
  concluido: "Concluído",
  arquivado: "Arquivado",
  descartado: "Descartado",
};

export const LINK_STATUS: Record<string, string> = {
  pendente: "Pendente",
  disponivel: "Disponível",
  redirecionado: "Redirecionado",
  indisponivel_temporario: "Indisponível no momento",
  privado: "Página privada",
  bloqueado: "Acesso bloqueado",
  removido: "Removido",
  arquivado: "Repositório arquivado",
  invalido: "Endereço inválido",
  sem_url: "Sem endereço",
};

export const ANALYSIS_STATUS: Record<string, string> = {
  pendente: "Na fila",
  processando: "Analisando",
  concluido: "Analisado",
  parcial: "Análise parcial",
  erro: "Falhou",
  aguardando_identificacao: "Aguardando identificação",
};

export const COMPLETENESS: Record<string, string> = {
  completo: "Completo",
  incompleto: "Incompleto",
  verificado: "Verificado",
};

export const PURPOSES: Record<string, string> = {
  design: "Design",
  frontend: "Frontend",
  backend: "Backend",
  banco: "Banco de dados",
  ia: "Inteligência artificial",
  integracoes: "Integrações",
  seguranca: "Segurança",
  performance: "Performance",
  marketing: "Marketing",
  monetizacao: "Monetização",
  deploy: "Deploy",
  documentacao: "Documentação",
};

export const RELATION_TYPES: Record<string, string> = {
  duplicata: "Possível duplicata",
  alternativa: "Alternativa",
  alternativa_gratuita: "Alternativa gratuita",
  complementa: "Complementa",
  guia_de: "Guia sobre",
  documentacao_de: "Documentação de",
  repositorio_de: "Repositório de",
  semelhante: "Finalidade semelhante",
};

export const PROJECT_STATUS: Record<string, string> = { ativo: "Ativo", ideia: "Ideia", pausado: "Pausado", concluido: "Concluído" };

export const COLLECTION_IDEAS = [
  "Ferramentas para instalar",
  "Aplicativos que quero testar",
  "Skills que quero aprender",
  "Projetos open source interessantes",
  "Alternativas gratuitas",
  "Referências de design",
  "Ideias de SaaS",
  "Cursos para fazer",
];

// Projetos citados pelo usuário no briefing; descrições apenas quando informadas por ele.
export const INITIAL_PROJECTS: { name: string; description?: string; keywords?: string[] }[] = [
  { name: "DuoMente", description: "App mobile para casais.", keywords: ["expo", "react native", "supabase", "mobile", "casal", "relacionamento"] },
  { name: "EditalFlash", description: "Micro-SaaS de análise de editais de licitação com IA.", keywords: ["saas", "ia", "pdf", "licitacao", "edital"] },
  { name: "Analisador de Carteira", description: "Análise e gestão da carteira de clientes.", keywords: ["dashboard", "crm", "carteira", "dados"] },
  { name: "Central de Pendências" },
  { name: "RoadTrip Companion", description: "App para usar durante viagens rodoviárias.", keywords: ["viagem", "mapa", "rota", "mobile", "pwa"] },
  { name: "MecânicoJusto", keywords: ["mecanica", "veiculos", "oficina"] },
  { name: "Aplicativo de Finanças Pessoais", description: "Prumo — finanças pessoais e do casal.", keywords: ["financas", "orcamento", "casal", "pwa"] },
  { name: "VanPaga" },
];

export function label(map: Record<string, string>, key?: string | null) {
  return (key && map[key]) || key || "";
}
