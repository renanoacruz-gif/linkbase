// Obsidian, nível 1: exportação em Markdown com frontmatter YAML, em lote (zip) ou individual, e URI de criação de nota.
// Todo texto vindo da web é tratado como dado não confiável: neutralizamos o que o Obsidian interpretaria
// (HTML, imagens remotas, blocos de código executáveis por plugins como Dataview/Templater, links obsidian://).
import { makeZip } from "./zip";
import { CATEGORY_BY_SLUG, CONTENT_TYPES } from "@/lib/taxonomy";
import { fold } from "@/lib/text";
import type { Artifact, ExportLink, IntegrationManifest, OutboundAdapter } from "./contracts";

export const OBSIDIAN_MANIFEST: IntegrationManifest = {
  id: "obsidian-export",
  name: "Obsidian — exportação em Markdown",
  version: "1.0.0",
  direction: "saida",
  transports: ["file", "uri", "rest"],
  capabilities: ["export"],
  scopes: ["library:export"],
  status: "experimental",
  summary: "Notas .md com frontmatter YAML (zip ou nota única) e URI para criar a nota no Obsidian.",
  evidence: ["tests/connect.spec.ts", "tests/connect-unit.spec.ts"],
  gated: true,
  limitations: [
    "Somente saída: não lê do Obsidian (níveis 2 e 3 são futuros).",
    "A URI obsidian://new foi gerada conforme a documentação, mas não foi testada em um Obsidian real.",
    "Exportar não é sincronizar: reexportar não atualiza notas já editadas no cofre.",
  ],
  docs: "docs/integrations/API_REFERENCE.md#obsidian",
};

/** Texto externo → Markdown inerte. */
export function safeText(s: string | null | undefined, max = 4000): string {
  if (!s) return "";
  return s
    .slice(0, max)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/`/g, "\\`")
    .replace(/!\[/g, "!\\[")
    .replace(/\[\[/g, "[\\[")
    .replace(/%%/g, "%\\%")
    .replace(/obsidian:\/\//gi, "obsidian:\\/\\/")
    .replace(/^(\s*)(---|\+\+\+)\s*$/gm, "$1\\$2")
    .replace(/^(\s*)#/gm, "$1\\#");
}

const yamlStr = (s: string) => JSON.stringify(s.replace(/[\u0000-\u001f\u007f]/g, " "));

/** Tag aceita pelo Obsidian: sem espaço, só letras, números, _, - e /; não pode ser só número. */
export function obsidianTag(t: string): string | null {
  const x = fold(t).trim().replace(/\s+/g, "-").replace(/[^a-z0-9_\-/]/g, "").replace(/^[-/]+|[-/]+$/g, "");
  return x && !/^\d+$/.test(x) ? x.slice(0, 60) : null;
}

const fileSafe = (s: string) =>
  s
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 90)
    .trim();

const iso = (d: string | Date) => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);

export function noteName(l: ExportLink): string {
  const base = fileSafe(l.title || l.url?.replace(/^https?:\/\//, "") || "Sem título") || "Sem título";
  return `${base} - ${l.seq}`;
}

export function notePath(l: ExportLink, root = "LinkBase"): string {
  const cat = fileSafe(CATEGORY_BY_SLUG[l.categories[0]]?.label || "Outros assuntos") || "Outros assuntos";
  return `${root}/${cat}/${noteName(l)}.md`;
}

export function renderNote(l: ExportLink): string {
  const tags = [...new Set(l.tags.map(obsidianTag).filter((x): x is string => !!x))];
  const cat = CATEGORY_BY_SLUG[l.categories[0]]?.label;
  const title = l.title || l.url || "Sem título";
  const fm = [
    "---",
    `title: ${yamlStr(title)}`,
    ...(l.url ? [`source: ${yamlStr(l.url)}`] : []),
    `linkbase_id: ${yamlStr(l.id)}`,
    `linkbase_seq: ${l.seq}`,
    ...(cat ? [`category: ${yamlStr(cat)}`] : []),
    ...(l.content_type ? [`type: ${yamlStr(CONTENT_TYPES[l.content_type] || l.content_type)}`] : []),
    ...(tags.length ? ["tags:", ...tags.map((t) => `  - ${t}`)] : ["tags: []"]),
    `saved_at: ${yamlStr(iso(l.added_at))}`,
    ...(l.is_private ? ["private: true"] : []),
    "---",
  ];
  const sec = (h: string, body: string | null) => (body && body.trim() ? [`## ${h}`, "", safeText(body), ""] : []);
  const body = [
    `# ${safeText(title, 300).replace(/\n/g, " ")}`,
    "",
    ...sec("Resumo", l.summary),
    ...sec("O que faz", l.what_it_does),
    ...sec("Onde se aplica", l.use_cases),
    ...sec("Como usar", l.how_to_use),
    ...sec("Anotações", l.notes),
    ...(l.url ? ["## Fonte original", "", l.url.replace(/[<>\s]/g, (c) => encodeURIComponent(c)), ""] : []),
  ];
  return [...fm, "", ...body].join("\n");
}

/** URI de criação de nota. Devolve null quando o conteúdo é grande demais para uma URI confiável. */
export function obsidianUri(l: ExportLink, vault?: string | null, root = "LinkBase"): { uri: string | null; reason?: string } {
  const content = renderNote(l);
  const q = new URLSearchParams();
  if (vault) q.set("vault", vault);
  q.set("file", notePath(l, root).replace(/\.md$/, ""));
  q.set("content", content);
  const uri = `obsidian://new?${q.toString().replace(/\+/g, "%20")}`;
  if (uri.length > 7000) return { uri: null, reason: "Nota grande demais para uma URI; use o arquivo .md." };
  return { uri };
}

export const obsidianAdapter: OutboundAdapter<{ root?: string; at?: Date }> = {
  manifest: OBSIDIAN_MANIFEST,
  render(links, options = {}): Artifact {
    const root = fileSafe(options.root || "LinkBase") || "LinkBase";
    const files = links.map((l) => ({ path: notePath(l, root), data: renderNote(l) }));
    // Dois itens com o mesmo título e número nunca colidem: o número do registro faz parte do nome.
    return { filename: `linkbase-obsidian-${(options.at ?? new Date()).toISOString().slice(0, 10)}.zip`, mime: "application/zip", body: makeZip(files, options.at) };
  },
};
