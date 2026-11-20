// Classificação local por regras — funciona sem IA e sem custo.
import { CATEGORIES } from "@/lib/taxonomy";
import { fold, sentences, tokens } from "@/lib/text";

export type RuleInput = {
  url?: string | null;
  domain?: string | null;
  title?: string | null;
  description?: string | null;
  text?: string | null;
  keywords?: string[];
  topics?: string[];
  kind?: string;
  isGithub?: boolean;
  isSkill?: boolean;
  isVideo?: boolean;
  isPdf?: boolean;
  jsonLdTypes?: string[];
  ogType?: string | null;
  license?: string | null;
  installHints?: string[];
  softwareOs?: string;
  price?: string;
};

export type RuleOutput = {
  content_type: string;
  categories: string[];
  subcategory: string | null;
  tags: string[];
  pricing: string;
  open_source: string;
  platforms: string[];
  install: string[];
};

// Casa no início de palavra ("remoto" não casa "moto"); "=termo" ou termos de até 3 letras exigem a palavra inteira.
const has = (hay: string, needle: string) => {
  const whole = needle.startsWith("=");
  const n = (whole ? needle.slice(1) : needle).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${n}${whole || needle.length <= 3 ? "([^a-z0-9]|$)" : ""}`).test(hay);
};

const DOMAIN_TYPES: [RegExp, string][] = [
  [/(^|\.)github\.com$/, "github"],
  [/(^|\.)gitlab\.com$/, "github"],
  [/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|loom\.com)$/, "video"],
  [/(^|\.)(udemy\.com|coursera\.org|alura\.com\.br|edx\.org|domestika\.org|skillshare\.com|rocketseat\.com\.br|dio\.me|hotmart\.com)$/, "curso"],
  [/(^|\.)(npmjs\.com|pypi\.org|crates\.io|pkg\.go\.dev|packagist\.org)$/, "pacote"],
  [/(^|\.)(chromewebstore\.google\.com|chrome\.google\.com|addons\.mozilla\.org|marketplace\.visualstudio\.com)$/, "extensao"],
  [/(^|\.)(apps\.apple\.com|play\.google\.com|microsoft\.com\/store)$/, "aplicativo"],
  [/(^|\.)(medium\.com|dev\.to|substack\.com|hashnode\.dev|linkedin\.com)$/, "artigo"],
  [/^docs\.|\.readthedocs\.io$|^developer\.|^developers\./, "documentacao"],
  [/(^|\.)(claude\.ai|chatgpt\.com|gemini\.google\.com)$/, "guia"],
];

const TECH_TAGS = [
  "react", "next.js", "nextjs", "typescript", "javascript", "python", "node", "docker", "supabase", "postgres", "sqlite", "tailwind", "shadcn", "figma",
  "openai", "claude", "anthropic", "gemini", "ollama", "llm", "rag", "mcp", "whatsapp", "n8n", "zapier", "notion", "obsidian", "=expo", "react native",
  "flutter", "swift", "ios", "android", "pwa", "api", "cli", "vscode", "cursor", "lovable", "bolt", "v0", "vercel", "cloudflare", "stripe", "seo",
  "three.js", "framer motion", "gsap", "vite", "svelte", "vue", "rust", "go", "kubernetes", "self-hosted", "open source", "pdf", "ocr", "automacao",
];

export function classify(inp: RuleInput): RuleOutput {
  const hay = fold([inp.title, inp.title, inp.description, inp.description, (inp.keywords || []).join(" "), (inp.topics || []).join(" "), (inp.text || "").slice(0, 15000)].join(" \n "));
  const head = fold([inp.title, inp.description, (inp.topics || []).join(" ")].join(" "));
  const domain = (inp.domain || "").toLowerCase();

  // Tipo
  let type = inp.kind === "note" ? "nota" : inp.isPdf ? "pdf" : "";
  if (!type) for (const [re, t] of DOMAIN_TYPES) if (re.test(domain)) { type = t; break; }
  if (inp.isVideo) type = "video";
  if (inp.isSkill && (type === "github" || !type)) type = "skill";
  if (!type) {
    if (/\b(skill|skills|plugin|mcp server|subagent)\b/.test(head)) type = "skill";
    else if (/\b(curso|course|aula|bootcamp|workshop)\b/.test(head)) type = "curso";
    else if (/\b(guia|guide|tutorial|how to|como fazer|passo a passo|cookbook)\b/.test(head)) type = "guia";
    else if (/\b(api|sdk)\b/.test(head) && /\b(reference|referencia|endpoint|docs|documentation)\b/.test(head)) type = "api";
    else if (/\b(documentation|documentacao|docs)\b/.test(head)) type = "documentacao";
    else if ((inp.jsonLdTypes || []).some((t) => /Application/i.test(t))) type = "aplicativo";
    else if ((inp.jsonLdTypes || []).some((t) => /Article|BlogPosting|NewsArticle/i.test(t)) || inp.ogType === "article") type = "artigo";
    else if (/\b(prompt|prompts)\b/.test(head)) type = "prompt";
    else type = "ferramenta";
  }
  if (inp.isGithub && inp.isSkill) type = "skill";

  // Categorias por pontuação de palavras-chave
  const scores = CATEGORIES.filter((c) => c.keywords.length)
    .map((c) => {
      let s = 0;
      for (const k of c.keywords) {
        if (has(head, k)) s += 3;
        else if (has(hay, k)) s += 1;
      }
      return { slug: c.slug, s };
    })
    .filter((x) => x.s >= 2)
    .sort((a, b) => b.s - a.s);
  const cats = scores.slice(0, 3).filter((x, i) => i === 0 || x.s >= scores[0].s * 0.45).map((x) => x.slug);
  if (inp.isGithub && !cats.includes("github")) cats.push("github");
  if (type === "skill" && !cats.includes("skills-agentes")) cats.unshift("skills-agentes");
  if ((type === "curso" || type === "video" || type === "guia") && !cats.includes("cursos") && cats.length < 4) cats.push("cursos");
  const categories = [...new Set(cats)].slice(0, 4);
  if (!categories.length) categories.push("outros");

  // Licença / open source / preço
  const lic = inp.license;
  const open_source = lic ? "sim" : inp.isGithub ? "nao_verificado" : /\bopen[- ]source\b|codigo aberto/.test(head) ? "sim" : "nao_verificado";
  let pricing = "desconhecido";
  if (inp.price != null) pricing = Number(inp.price) === 0 ? "gratuito" : "pago";
  if (open_source === "sim") pricing = /\b(pricing|plans|planos|cloud|pro plan|enterprise)\b/.test(hay) ? "freemium" : "open_source";
  else if (/\bfree (plan|tier)|plano gratuito|gratis para sempre|free forever|freemium\b/.test(hay) && /\b(pro|premium|paid|pago|upgrade|\/mo|\/month|por mes)\b/.test(hay)) pricing = "freemium";
  else if (/\b(100% free|totalmente gratuito|completely free|free to use|gratuito|gratis)\b/.test(head)) pricing = "gratuito";
  else if (/\b(\$\d+|r\$ ?\d+|\/month|\/mes|per month|por mes|subscription|assinatura)\b/.test(hay) && !/\bfree\b/.test(head)) pricing = "pago";

  // Plataformas e instalação
  const platforms = new Set<string>();
  const os = fold(inp.softwareOs || "");
  const pl = hay + " " + os;
  if (/\bwindows\b/.test(pl)) platforms.add("Windows");
  if (/\bmacos\b|\bmac os\b|\bos x\b|\bfor mac\b|\bpara mac\b/.test(pl)) platforms.add("macOS");
  if (/\blinux\b|\bubuntu\b|\bdebian\b/.test(pl)) platforms.add("Linux");
  if (/\bios\b|\biphone\b|\bipad\b|app store/.test(pl) || domain === "apps.apple.com") platforms.add("iOS");
  if (/\bandroid\b|google play/.test(pl) || domain === "play.google.com") platforms.add("Android");
  if (["ferramenta", "site", "api"].includes(type) || /\bweb app\b|\bbrowser\b|navegador|online/.test(head)) platforms.add("Web");

  const install = new Set<string>();
  const hints = fold((inp.installHints || []).join(" \n "));
  if (/docker/.test(hints) || /docker compose|docker-compose|docker run/.test(hay)) install.add("Docker");
  if (/\bnpm |npx |pnpm |yarn |bunx? /.test(hints)) install.add("npm");
  if (/pip3? install|pipx|uv /.test(hints)) install.add("pip");
  if (/brew install/.test(hints)) install.add("Homebrew");
  if (/\b(cli|command line|linha de comando|terminal)\b/.test(head) || /cargo install|go install|curl .*sh/.test(hints)) install.add("CLI");
  if (type === "extensao" || /chrome extension|extensao do chrome|browser extension/.test(head)) install.add("Extensão");
  if (type === "aplicativo" || /\b(download|baixar) (the )?app\b|desktop app|aplicativo para/.test(head)) install.add("Aplicativo");
  if (/self[- ]host|auto-hosped|selfhost/.test(hay)) install.add("Self-hosted");
  if (type === "api") install.add("API");
  if (platforms.has("Web") && !install.size && type !== "guia" && type !== "artigo" && type !== "video" && type !== "curso") install.add("Web");

  // Tags
  const tagSet = new Set<string>();
  for (const t of [...(inp.topics || []), ...(inp.keywords || [])]) {
    const f = fold(t).trim();
    if (f && f.length <= 30) tagSet.add(f);
  }
  for (const t of TECH_TAGS) if (has(head, t) || (tagSet.size < 6 && has(hay.slice(0, 4000), t))) tagSet.add(t.replace(/^=/, ""));
  if (tagSet.size < 3) {
    const freq = new Map<string, number>();
    for (const tk of tokens(head)) if (tk.length > 3 && !/^\d+$/.test(tk)) freq.set(tk, (freq.get(tk) || 0) + 1);
    [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).forEach(([t]) => tagSet.add(t));
  }

  const subcategory = categories[0] === "outros" ? null : (inp.topics || [])[0] || [...tagSet][0] || null;
  return { content_type: type, categories, subcategory, tags: [...tagSet].slice(0, 12), pricing, open_source, platforms: [...platforms], install: [...install] };
}

// Resumo sem IA: usa apenas o que o próprio conteúdo declara.
export function ruleSummary(desc: string | null | undefined, text: string | null | undefined): { summary: string | null; what: string | null } {
  const base = (desc || "").trim() || (text || "").trim().slice(0, 800);
  if (!base) return { summary: null, what: null };
  const summary = sentences(base, 3).slice(0, 420);
  const what = sentences(base, 1).slice(0, 220);
  return { summary, what };
}
