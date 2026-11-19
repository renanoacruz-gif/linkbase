// Leitura de repositórios pela API oficial do GitHub (somente leitura, nada é executado).
import { installHintsFrom } from "./extract";

const API = process.env.GITHUB_API_BASE || "https://api.github.com";

export class RateLimited extends Error {
  constructor(public resetAt: Date) {
    super("Limite da API do GitHub atingido.");
  }
}

async function gh(path: string, accept = "application/vnd.github+json") {
  const headers: Record<string, string> = { accept, "user-agent": "LinkBase", "x-github-api-version": "2022-11-28" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(API + path, { headers, signal: ctrl.signal });
    if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
      throw new RateLimited(new Date(Number(res.headers.get("x-ratelimit-reset") || 0) * 1000 || Date.now() + 3600_000));
    }
    return res;
  } finally {
    clearTimeout(t);
  }
}

export type RepoInfo = {
  status: number;
  fullName: string;
  description: string | null;
  homepage: string | null;
  language: string | null;
  languages: string[];
  license: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  archived: boolean;
  fork: boolean;
  topics: string[];
  pushedAt: string | null;
  createdAt: string | null;
  release: { tag: string; name: string | null; publishedAt: string | null } | null;
  rootFiles: string[];
  readme: string;
  installHints: string[];
  requirements: string[];
  isSkill: boolean;
  maintenance: "ativo" | "moderado" | "baixo" | "arquivado" | "desconhecido";
};

export async function readRepo(owner: string, repo: string): Promise<RepoInfo | { status: number }> {
  const r = await gh(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  if (!r.ok) return { status: r.status };
  const d = await r.json();
  const [readmeRes, relRes, rootRes, langRes] = await Promise.all([
    gh(`/repos/${d.full_name}/readme`, "application/vnd.github.raw").catch(() => null),
    gh(`/repos/${d.full_name}/releases/latest`).catch(() => null),
    gh(`/repos/${d.full_name}/contents/`).catch(() => null),
    gh(`/repos/${d.full_name}/languages`).catch(() => null),
  ]);
  const readme = readmeRes?.ok ? (await readmeRes.text()).slice(0, 80000) : "";
  const rel = relRes?.ok ? await relRes.json() : null;
  const root = rootRes?.ok ? ((await rootRes.json()) as { name: string }[]).map((f) => f.name) : [];
  const langs = langRes?.ok ? Object.keys(await langRes.json()).slice(0, 6) : [];
  const pushed = d.pushed_at ? new Date(d.pushed_at) : null;
  const ageDays = pushed ? (Date.now() - pushed.getTime()) / 86400000 : null;
  const lower = readme.toLowerCase();
  const requirements = new Set<string>();
  const reqPatterns: [RegExp, string][] = [
    [/node(?:\.js)?\s*(?:>=|v|version)?\s*(\d{2})/i, "Node.js $1+"],
    [/python\s*(?:>=|version)?\s*(3\.\d{1,2})/i, "Python $1+"],
    [/\bdocker\b/i, "Docker"],
    [/\b(?:nvidia|cuda|gpu)\b/i, "GPU (citada no README)"],
    [/\bpostgres(?:ql)?\b/i, "PostgreSQL"],
    [/\bredis\b/i, "Redis"],
    [/\bapi key\b|\bapi_key\b|chave de api/i, "Chave de API de terceiros"],
  ];
  for (const [re, label] of reqPatterns) {
    const m = readme.match(re);
    if (m) requirements.add(label.replace("$1", m[1] || ""));
  }
  if (root.includes("package.json")) requirements.add("Node.js");
  if (root.some((f) => ["requirements.txt", "pyproject.toml", "setup.py"].includes(f))) requirements.add("Python");
  if (root.some((f) => /^(dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/i.test(f))) requirements.add("Docker (opcional ou obrigatório)");
  return {
    status: 200,
    fullName: d.full_name,
    description: d.description,
    homepage: d.homepage || null,
    language: d.language,
    languages: langs,
    license: d.license?.spdx_id && d.license.spdx_id !== "NOASSERTION" ? d.license.spdx_id : d.license?.name || null,
    stars: d.stargazers_count,
    forks: d.forks_count,
    openIssues: d.open_issues_count,
    archived: !!d.archived,
    fork: !!d.fork,
    topics: d.topics || [],
    pushedAt: d.pushed_at,
    createdAt: d.created_at,
    release: rel?.tag_name ? { tag: rel.tag_name, name: rel.name, publishedAt: rel.published_at } : null,
    rootFiles: root.slice(0, 80),
    readme,
    installHints: installHintsFrom(readme),
    requirements: [...requirements],
    isSkill:
      root.includes("SKILL.md") || root.includes(".claude-plugin") || /\bskill\.md\b|claude code plugin|mcp server|model context protocol|\/plugin install|claude mcp add/.test(lower),
    maintenance: d.archived ? "arquivado" : ageDays == null ? "desconhecido" : ageDays < 90 ? "ativo" : ageDays < 365 ? "moderado" : "baixo",
  };
}

export async function searchRepos(q: string) {
  const r = await gh(`/search/repositories?q=${encodeURIComponent(q)}&per_page=5`);
  if (!r.ok) return [];
  const d = await r.json();
  return (d.items || []).map((x: { html_url: string; full_name: string; description: string; stargazers_count: number }) => ({
    url: x.html_url,
    title: x.full_name,
    description: x.description,
    stars: x.stargazers_count,
  }));
}
