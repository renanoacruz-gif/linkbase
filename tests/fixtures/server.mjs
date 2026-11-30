// Servidor de fixtures para testes: páginas, GitHub API simulada e provedor de IA compatível com OpenAI.
import http from "node:http";
import { createHash } from "node:crypto";
const PORT = Number(process.env.FIXTURE_PORT || 4010);
const page = (title, desc, body, extra = "") => `<!doctype html><html lang="pt-BR"><head><title>${title}</title>
<meta name="description" content="${desc}"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<link rel="icon" href="/favicon.ico">${extra}</head><body><main><h1>${title}</h1>${body}</main></body></html>`;
const long = (s) => Array(12).fill(s).join(" ");
const PDF = (() => {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>"];
  const stream = "BT /F1 18 Tf 72 720 Td (Manual de Docker Compose para self-hosting) Tj ET";
  objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Title (Manual Docker Compose) >>");
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, "latin1");
})();
const PAGES = {
  "/tool": () => page("Spacedesk — use o tablet como segundo monitor", "Spacedesk transforma tablets e celulares Android, iOS e Windows em segundo monitor via Wi-Fi. Gratuito para uso pessoal.", `<p>${long("Spacedesk é um aplicativo gratuito que permite usar um tablet como segunda tela para o computador Windows. Funciona com Android, iPhone e iPad pela rede local.")}</p><p>Download para Windows 10 e 11.</p>`, `<script type="application/ld+json">{"@type":"SoftwareApplication","operatingSystem":"Windows, Android, iOS","offers":{"price":"0","priceCurrency":"USD"}}</script>`),
  "/tool-paid": () => page("DisplayPro — segunda tela profissional", "DisplayPro transforma o iPad em monitor extra para Mac e Windows. Assinatura de $9.99/month.", `<p>${long("DisplayPro é um app pago por assinatura para usar o tablet como segundo monitor com baixa latência. Plans start at $9.99/month.")}</p>`),
  "/guide": () => page("Guia: como usar o Claude Cookbooks", "Guia explicativo sobre os notebooks oficiais Claude Cookbooks da Anthropic.", `<p>${long("Este guia explica como aproveitar o Claude Cookbooks, um repositório com exemplos de RAG, tool use e agentes com a API do Claude.")}</p><p>Repositório oficial: <a href="https://github.com/anthropics/claude-cookbooks">github.com/anthropics/claude-cookbooks</a>. Documentação: <a href="http://127.0.0.1:${PORT}/docs">docs</a>.</p><pre><code>git clone https://github.com/anthropics/claude-cookbooks</code></pre>`, '<meta property="og:type" content="article">'),
  "/docs": () => page("Documentação da API Claude", "Referência da API e guias de prompt engineering.", `<p>${long("Documentação oficial com referência de endpoints, autenticação, SDK em Python e TypeScript e boas práticas de prompt.")}</p>`),
  "/whatsapp-api": () => page("Evolution API — integre o WhatsApp ao seu SaaS", "API open source para enviar e receber mensagens de WhatsApp em aplicações e automações com n8n.", `<p>${long("A Evolution API permite integrar WhatsApp a um SaaS via REST e webhooks. Pode ser instalada com Docker Compose em um servidor próprio (self-hosted).")}</p><pre><code>docker compose up -d</code></pre>`),
  "/design-skill": () => page("Frontend Design Skill para Claude Code", "Skill que ajuda o Claude Code a criar interfaces com design profissional e menos aparência genérica.", `<p>${long("Esta skill para Claude Code melhora o design de sites: tipografia, paleta de cores, layout e componentes. Instale com /plugin install e revise as permissões.")}</p>`),
  "/curso": () => page("Curso de React Native com Expo", "Aulas práticas para criar aplicativos iPhone e Android com Expo e Supabase.", `<p>${long("Neste curso você aprende a criar aplicativos mobile com React Native, Expo Router e Supabase, publicando na App Store e Google Play.")}</p>`),
};
function json(res, code, data, headers = {}) { res.writeHead(code, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(data)); }
const vec = (t) => { const v = new Array(64).fill(0); for (const w of String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((x) => x.length > 2)) { const h = createHash("md5").update(w).digest(); v[h[0] % 64] += 1; v[h[1] % 64] += 0.5; } return v; };
const OUTBOX = [];
let ghHits = 0; // leituras recebidas em /gh/* (GitHub simulado)
let officeFail = false; // GitHub do Office: o teste liga a falha para verificar o registro de erro
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  let body = "";
  for await (const c of req) body += c;
  // Página de membros: o servidor (sem cookie) vê o login; o navegador do usuário (com cookie) vê o conteúdo.
  if (p === "/members") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    if (!/(^|;\s*)member=1/.test(req.headers.cookie || "")) return res.end(page("Entrar — Clube Self-Hosting", "Área de membros", `<p>Faça login para continuar.</p><form><input name="email"><input type="password" name="senha"><button>Entrar</button></form>`));
    const ld = { "@context": "https://schema.org", "@type": "Product", name: "Kit Homelab Pro", offers: { "@type": "Offer", price: "199.90", priceCurrency: "BRL", availability: "https://schema.org/InStock" }, aggregateRating: { "@type": "AggregateRating", ratingValue: "4.8", reviewCount: "112" } };
    return res.end(page("Kit Homelab Pro — guia para membros", "Guia exclusivo de montagem de homelab com Docker e Proxmox.",
      `<article><p>${long("Este guia exclusivo para membros mostra como montar um homelab com Proxmox, Docker Compose e backups automáticos.")}</p>
      <p id="trecho">Trecho importante para guardar no cofre do LinkBase.</p>
      <img src="/img/foto.svg" alt="Rack do homelab" width="640" height="400">
      <pre><code>docker compose up -d\nnpm run build</code></pre>
      <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" width="560" height="315"></iframe>
      <iframe src="http://${/^localhost/.test(req.headers.host || "") ? "127.0.0.1" : "localhost"}:${PORT}/embed" width="480" height="240"></iframe>
      <form><input type="hidden" name="csrf" value="SEGREDO-CSRF-123"><input name="q" value="valor-digitado-secreto"><input type="password" value="senha-secreta"></form></article>`,
      `<meta name="csrf-token" content="SEGREDO-META-456"><script type="application/ld+json">${JSON.stringify(ld)}</script><script>window.__STATE__={token:"SEGREDO-SCRIPT-789"}</script>`));
  }
  if (p === "/embed") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(`<!doctype html><html><body><p>${long("Aula incorporada de outro domínio sobre redes VLAN no homelab.")}</p></body></html>`); }
  if (p === "/img/foto.svg") { res.writeHead(200, { "content-type": "image/svg+xml" }); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#135C3A"/></svg>'); }
  if (PAGES[p]) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(PAGES[p]()); }
  // Resend simulado: guarda os e-mails enviados para os testes lerem o link de confirmação.
  if (p === "/resend/emails" && req.method === "POST") { try { OUTBOX.push(JSON.parse(body)); } catch { /* ignora */ } return json(res, 200, { id: "sim" }); }
  if (p === "/resend/outbox") return json(res, 200, OUTBOX);
  if (p === "/favicon.ico") { res.writeHead(200, { "content-type": "image/x-icon" }); return res.end(Buffer.alloc(16)); }
  if (p === "/redirect") { res.writeHead(301, { location: "/tool" }); return res.end(); }
  if (p === "/moved") { res.writeHead(301, { location: "/docs" }); return res.end(); }
  if (p === "/gone") { res.writeHead(404); return res.end("not found"); }
  if (p === "/private") { res.writeHead(401); return res.end("login"); }
  if (p === "/blocked") { res.writeHead(429); return res.end("slow down"); }
  if (p === "/doc.pdf") { res.writeHead(200, { "content-type": "application/pdf" }); return res.end(PDF); }
  // GitHub simulado para o Office: exige o token de teste; /office-fx/mode?fail=1 faz a API falhar
  if (p === "/office-fx/mode") { officeFail = url.searchParams.get("fail") === "1"; return json(res, 200, { fail: officeFail }); }
  const og = p.match(/^\/office-gh\/repos\/acme\/linkbase(\/.*)?$/);
  if (og) {
    if (req.headers.authorization !== "Bearer tok-gh-teste") return json(res, 401, { message: "Bad credentials" });
    if (officeFail) return json(res, 500, { message: "indisponível" });
    const sub = og[1] || "";
    if (!sub) return json(res, 200, { default_branch: "main", open_issues_count: 5 });
    if (sub === "/commits") return json(res, 200, Array.from({ length: url.searchParams.get("per_page") === "1" ? 1 : 4 }, (_, i) => ({ sha: `${"abc1234"}${String(i).repeat(33)}`, commit: { committer: { date: "2026-11-22T14:19:22Z" } } })));
    if (sub === "/pulls") return json(res, 200, [{ number: 11 }, { number: 12 }]);
    return json(res, 404, { message: "Not Found" });
  }
  // GitHub API simulada. /gh/_stats informa quantas leituras o app fez aqui: o e2e usa para provar que o servidor do app está com GITHUB_API_BASE apontando para esta fixture (e não para o GitHub ao vivo).
  if (p === "/gh/_stats") return json(res, 200, { hits: ghHits });
  if (p.startsWith("/gh/")) ghHits++;
  const gh = p.match(/^\/gh\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
  if (gh) {
    const [, o, r, sub = ""] = gh;
    if (r === "nao-existe") return json(res, 404, { message: "Not Found" });
    const full = `${o}/${r}`;
    if (!sub) return json(res, 200, { full_name: full, description: r === "claude-cookbooks" ? "A collection of notebooks/recipes showcasing ways of using Claude." : "Self-hosted bookmark manager with AI tagging", homepage: r === "claude-cookbooks" ? `http://127.0.0.1:${PORT}/docs` : null, language: r === "claude-cookbooks" ? "Jupyter Notebook" : "TypeScript", license: { spdx_id: r === "claude-cookbooks" ? "MIT" : "AGPL-3.0" }, stargazers_count: 21000, forks_count: 3000, open_issues_count: 40, archived: r === "velho", fork: false, topics: r === "claude-cookbooks" ? ["claude", "anthropic", "rag", "agents"] : ["bookmarks", "self-hosted", "docker"], pushed_at: new Date(Date.now() - 86400000 * 10).toISOString(), created_at: "2023-01-01T00:00:00Z" });
    if (sub === "/readme") { res.writeHead(200, { "content-type": "text/plain" }); return res.end(r === "claude-cookbooks" ? "# Claude Cookbooks\nRecipes for RAG, tool use and agents. Requires Python 3.10 and an API key.\n\n```\npip install anthropic\n```\n" : "# Karakeep\nBookmark everything. Run with Docker.\n\n```\ndocker compose up -d\n```\n"); }
    if (sub === "/releases/latest") return json(res, 200, { tag_name: "v1.2.0", name: "1.2.0", published_at: "2026-10-01T00:00:00Z" });
    if (sub === "/contents/") return json(res, 200, r === "claude-cookbooks" ? [{ name: "README.md" }, { name: "requirements.txt" }] : [{ name: "docker-compose.yml" }, { name: "package.json" }, { name: "README.md" }]);
    if (sub === "/languages") return json(res, 200, { Python: 1000, TypeScript: 200 });
  }
  if (p === "/gh/search/repositories") return json(res, 200, { items: [{ html_url: "https://github.com/anthropics/claude-cookbooks", full_name: "anthropics/claude-cookbooks", description: "Notebooks", stargazers_count: 21000 }, { html_url: "https://github.com/exemplo/cookbooks-fork", full_name: "exemplo/cookbooks-fork", description: "Fork", stargazers_count: 3 }] });
  // IA simulada (compatível com OpenAI)
  if (p === "/ai/v1/models") return json(res, 200, { data: [{ id: "mock-chat" }, { id: "mock-embed" }] });
  if (p === "/ai/v1/embeddings") { const b = JSON.parse(body); return json(res, 200, { data: b.input.map((t) => ({ embedding: vec(t) })), usage: { total_tokens: 10 } }); }
  if (p === "/ai/v1/chat/completions") {
    const b = JSON.parse(body);
    const sys = b.messages[0].content, user = b.messages[1].content;
    if (sys.includes("Responda SOMENTE com um objeto JSON")) {
      const title = (user.match(/Título detectado: (.*)/) || [])[1] || "";
      return json(res, 200, { choices: [{ message: { content: JSON.stringify({ titulo: null, resumo: `Resumo gerado pela IA de teste para ${title}.`, o_que_faz: `Ferramenta descrita em ${title}.`, para_que_serve: "Usar como referência em projetos.", como_usar: "Acesse o site e siga a documentação.", tipo: "ferramenta", categorias: ["ia", "nao-existe"], tags: ["teste-ia"], preco: "gratuito", plataformas: ["Web"], instalacao: ["Web"], requisitos: null, especifico: { problema_resolvido: "Organizar conhecimento", funcionalidades: ["a", "b"] }, aplicacoes_projetos: "Pode ajudar no DuoMente." }) } }], usage: { prompt_tokens: 500, completion_tokens: 120 } });
    }
    if (sys.includes("Responda apenas: ok")) return json(res, 200, { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 5, completion_tokens: 1 } });
    const seqs = [...user.matchAll(/\[#(\d+)\]/g)].map((m) => m[1]).slice(0, 2);
    return json(res, 200, { choices: [{ message: { content: `### Da sua biblioteca\n- Encontrei ${seqs.map((s) => `[#${s}]`).join(" e ") || "nada"} relacionados à pergunta.\n\n### Fora da biblioteca (conhecimento geral — verifique)\n- Resposta de teste.` } }], usage: { prompt_tokens: 800, completion_tokens: 60 } });
  }
  res.writeHead(404); res.end("fixture 404");
});
server.listen(PORT, "127.0.0.1", () => console.log("fixtures on", PORT));
