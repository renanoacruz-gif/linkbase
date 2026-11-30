import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasScope, needsPaidApi, SCOPE_LIST, RESERVED_SCOPES } from "../src/server/connect/scopes";
import { MANIFESTS, validateCatalog, isEnabled, enabledIds } from "../src/server/connect/registry";
import { crc32, makeZip, safeZipPath } from "../src/server/connect/zip";
import { noteName, notePath, obsidianTag, obsidianUri, renderNote, safeText } from "../src/server/connect/obsidian";
import { emit, makeEvent, onEvent, publicEvent } from "../src/server/connect/events";
import { errorBody, pageOf, pagination } from "../src/server/connect/views";
import type { ExportLink } from "../src/server/connect/contracts";

// Módulos puros do LinkBase Connect: não precisam de servidor nem de banco.
// Rodar: npx playwright test tests/connect-unit.spec.ts

const link = (o: Partial<ExportLink> = {}): ExportLink => ({
  id: "11111111-1111-4111-8111-111111111111", seq: 7, kind: "link", url: "https://exemplo.com/guia?id=7", title: "Guia de exemplo", summary: "Resumo curto.", what_it_does: null, use_cases: null,
  how_to_use: null, content_type: "guia", categories: ["ia"], tags: ["Inteligência Artificial", "pesquisa"], notes: null, is_private: false, added_at: "2026-11-27T10:00:00Z", ...o,
});

test.describe("permissões", () => {
  test("captura mantém só o alcance que já tinha; nada mais é implícito", () => {
    expect(hasScope(["captura"], "captura")).toBe(true);
    expect(hasScope(["captura"], "links:write")).toBe(true);
    for (const s of ["links:read", "library:search", "library:export", "categories:read", "tags:read", "analise"]) expect(hasScope(["captura"], s), s).toBe(false);
    expect(hasScope(["analise"], "links:write")).toBe(false);
    expect(hasScope([], "links:read")).toBe(false);
    expect(hasScope(undefined, "links:read")).toBe(false);
    expect(hasScope(["links:read"], "links:write")).toBe(false);
  });
  test("nenhuma permissão destrutiva é concedível; as reservadas não existem no catálogo", () => {
    expect(SCOPE_LIST).not.toContain("links:delete");
    for (const r of RESERVED_SCOPES) expect(SCOPE_LIST as string[]).not.toContain(r);
    expect(SCOPE_LIST).toContain("library:export");
  });
  test("só a captura é livre em qualquer plano", () => {
    expect(needsPaidApi(["captura"])).toBe(false);
    expect(needsPaidApi(["captura", "links:read"])).toBe(true);
    expect(needsPaidApi(["analise"])).toBe(true);
  });
});

test.describe("registro de integrações", () => {
  test("catálogo consistente: sem 'disponível' sem prova, sem planejada alegando evidência", () => {
    expect(validateCatalog()).toEqual([]);
  });
  test("toda evidência aponta para um arquivo de teste que existe", () => {
    for (const m of MANIFESTS) for (const f of m.evidence) expect(existsSync(join(__dirname, "..", f)), `${m.id} → ${f}`).toBe(true);
  });
  test("o validador reprova catálogo desonesto", () => {
    const base = MANIFESTS.find((m) => m.id === "rest-api-v1")!;
    expect(validateCatalog([{ ...base, evidence: [] }]).join()).toMatch(/sem evidência/);
    expect(validateCatalog([{ ...base, status: "disponivel" }]).join()).toMatch(/não pode estar desligada/);
    expect(validateCatalog([{ ...base, status: "planejada" }]).join()).toMatch(/planejada não pode alegar/);
    expect(validateCatalog([base, base]).join()).toMatch(/repetido/);
  });
  test("integrações novas começam desligadas; só LB_CONNECT_ENABLED as liga", () => {
    expect(isEnabled("rest-api-v1", "")).toBe(false);
    expect(isEnabled("rest-api-v1", undefined as unknown as string)).toBe(isEnabled("rest-api-v1"));
    expect(isEnabled("rest-api-v1", "rest-api-v1")).toBe(true);
    expect(isEnabled("obsidian-export", "rest-api-v1")).toBe(false);
    expect(isEnabled("rest-api-v1", " REST-API-V1 , x")).toBe(true);
  });
  test("'all' liga só o que tem código; planejadas nunca respondem", () => {
    const all = enabledIds("all");
    expect(all.has("rest-api-v1")).toBe(true);
    expect(all.has("mcp-server")).toBe(false);
    expect(isEnabled("mcp-server", "mcp-server")).toBe(false);
    expect(isEnabled("webhooks", "all")).toBe(false);
    expect(isEnabled("nao-existe", "all")).toBe(false);
  });
  test("o que já existia continua ligado sem configuração", () => {
    for (const id of ["extensao-navegador", "assistente-analise", "importacao-arquivos"]) expect(isEnabled(id, ""), id).toBe(true);
  });
});

test.describe("zip", () => {
  test("CRC-32 confere com o vetor padrão", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  test("arquivo válido segundo o unzip, com acentos e conteúdo íntegro", () => {
    const dir = mkdtempSync(join(tmpdir(), "lbzip-"));
    const zip = makeZip([
      { path: "LinkBase/Inteligência artificial/Ação - 1.md", data: "# Olá\nconteúdo ç ã é\n" },
      { path: "LinkBase/b.md", data: new Uint8Array([1, 2, 3, 255]) },
    ]);
    const f = join(dir, "t.zip");
    writeFileSync(f, zip);
    expect(execFileSync("unzip", ["-t", f]).toString()).toMatch(/No errors detected/);
    const out = execFileSync("python3", ["-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print('|'.join(sorted(z.namelist())));print(z.read('LinkBase/Inteligência artificial/Ação - 1.md').decode('utf8'),end='')", f]).toString();
    expect(out).toContain("LinkBase/Inteligência artificial/Ação - 1.md|LinkBase/b.md");
    expect(out).toContain("conteúdo ç ã é");
  });
  test("caminho nunca sai da pasta; repetidos são recusados", () => {
    expect(safeZipPath("../../etc/passwd")).toBe("etc/passwd");
    expect(safeZipPath("/abs/../x\\y:z.md")).toBe("abs/x/y_z.md");
    expect(() => makeZip([{ path: "a.md", data: "1" }, { path: "a.md", data: "2" }])).toThrow(/repetido/);
    expect(() => makeZip([{ path: "..", data: "1" }])).toThrow(/inválido/);
  });
});

test.describe("Obsidian", () => {
  test("frontmatter YAML completo e tags no formato do Obsidian", () => {
    const md = renderNote(link());
    expect(md.startsWith("---\n")).toBe(true);
    const fm = md.split("---")[1];
    expect(fm).toContain('title: "Guia de exemplo"');
    expect(fm).toContain('source: "https://exemplo.com/guia?id=7"');
    expect(fm).toContain('linkbase_id: "11111111-1111-4111-8111-111111111111"');
    expect(fm).toContain('category: "Inteligência artificial"');
    expect(fm).toContain("tags:\n  - inteligencia-artificial\n  - pesquisa");
    expect(fm).toContain('saved_at: "2026-11-27"');
    expect(md).toContain("# Guia de exemplo");
    expect(md).toContain("## Fonte original\n\nhttps://exemplo.com/guia?id=7");
  });
  test("tags inválidas são corrigidas ou descartadas", () => {
    expect(obsidianTag("Machine Learning")).toBe("machine-learning");
    expect(obsidianTag("2024")).toBeNull();
    expect(obsidianTag("##$%")).toBeNull();
    expect(obsidianTag("ia/agentes")).toBe("ia/agentes");
  });
  test("título hostil não quebra o frontmatter nem a estrutura da nota", () => {
    const md = renderNote(link({ title: 'Linha 1\n---\ntags: [x]\n"aspas"', url: "https://a.test/x y" }));
    const fm = md.split("\n---\n")[0];
    expect(fm.split("\n").filter((l) => l.startsWith("title:"))).toHaveLength(1);
    expect(fm).not.toMatch(/^tags: \[x\]/m);
    expect(md).toContain("https://a.test/x%20y");
  });
  test("conteúdo da web é neutralizado: HTML, imagem remota, Dataview, Templater, wikilink, obsidian://", () => {
    const hostile = [
      "<script>alert(1)</script>", "![t](http://evil.test/pixel.png)", "```dataviewjs\ndv.view('x')\n```", "`= this.file`", "<% tp.system.prompt() %>",
      "[[Nota Secreta]]", "[x](obsidian://advanced-uri?commandid=app:delete-file)", "%% comentário %%", "---\nfrontmatter falso: 1\n---", "# Título injetado",
    ].join("\n");
    const md = renderNote(link({ summary: hostile, notes: hostile, how_to_use: hostile }));
    const body = md.split("\n---\n").slice(1).join("\n---\n");
    for (const bad of ["<script", "![", "```", "[[", "<%", "obsidian://", "%%"]) expect(body, bad).not.toContain(bad);
    expect(body).not.toMatch(/^`= /m);
    expect(body).not.toMatch(/^---$/m);
    expect(body).not.toMatch(/^# Título injetado/m);
    expect(safeText("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
  });
  test("nomes de arquivo seguros e sem colisão entre itens de mesmo título", () => {
    const a = link({ title: 'a/b\\c:d*e?f"g<h>i|j#k^l[m]n', seq: 1 });
    const b = link({ title: a.title, seq: 2 });
    expect(noteName(a)).not.toMatch(/[\\/:*?"<>|#^[\]]/);
    expect(notePath(a)).toMatch(/^LinkBase\/Inteligência artificial\/[^/]+\.md$/);
    expect(notePath(a)).not.toBe(notePath(b));
    expect(notePath(link({ title: null, url: null, categories: [] }))).toBe("LinkBase/Outros assuntos/Sem título - 7.md");
    expect(notePath(link({ title: "x".repeat(500) })).length).toBeLessThan(160);
  });
  test("URI de criação de nota: conteúdo íntegro; null quando grande demais", () => {
    const l = link();
    const { uri } = obsidianUri(l, "Meu Cofre");
    expect(uri).toMatch(/^obsidian:\/\/new\?vault=Meu%20Cofre&file=/);
    const q = new URL(uri!.replace("obsidian://", "https://x/")).searchParams;
    expect(q.get("vault")).toBe("Meu Cofre");
    expect(q.get("file")).toBe("LinkBase/Inteligência artificial/Guia de exemplo - 7");
    expect(q.get("content")).toBe(renderNote(l));
    const big = obsidianUri(link({ summary: "x".repeat(4000), notes: "y".repeat(4000) }));
    expect(big.uri).toBeNull();
    expect(big.reason).toMatch(/grande demais/);
  });
});

test.describe("eventos", () => {
  test("ouvinte recebe; ouvinte com erro não derruba a emissão; corpo público não traz user_id", async () => {
    const got: string[] = [];
    const off1 = onEvent(() => { throw new Error("falha proposital"); });
    const off2 = onEvent((e) => { got.push(e.type); });
    const e = await emit("link.created", "user-1", { id: "x" });
    off1(); off2();
    expect(got).toEqual(["link.created"]);
    expect(e).toMatchObject({ version: 1, user_id: "user-1" });
    expect(publicEvent(e)).not.toHaveProperty("user_id");
    expect(makeEvent("link.updated", "u", {}).id).not.toBe(makeEvent("link.updated", "u", {}).id);
    await emit("link.created", "user-1", {}); // sem ouvintes: não faz nada
    expect(got).toHaveLength(1);
  });
});

test.describe("paginação e erros", () => {
  const q = (o: Record<string, string>) => (k: string) => o[k] ?? null;
  test("limites e valores inválidos", () => {
    expect(pagination(q({}))).toEqual({ limit: 50, offset: 0 });
    expect(pagination(q({ limit: "100", offset: "20" }))).toEqual({ limit: 100, offset: 20 });
    for (const bad of [{ limit: "0" }, { limit: "101" }, { limit: "x" }, { limit: "1.5" }, { offset: "-1" }]) expect(() => pagination(q(bad)), JSON.stringify(bad)).toThrow();
    expect(pageOf(2, 0, 5, 2)).toEqual({ limit: 2, offset: 0, total: 5, next_offset: 2 });
    expect(pageOf(2, 4, 5, 1).next_offset).toBeNull();
  });
  test("corpo de erro padronizado e sem vazamento", () => {
    expect(errorBody(404, "x", undefined, "rid")).toEqual({ error: { code: "not_found", message: "x" }, request_id: "rid" });
    expect(errorBody(402, "x", { codigo: "LIMITE_PLANO", recurso: "api_token" }, "r").error.code).toBe("plan_limit");
    expect(errorBody(403, "x", { required_scope: "links:read" }, "r").error.details).toEqual({ required_scope: "links:read" });
    expect(errorBody(409, "x", { code: "version_conflict" }, "r").error.code).toBe("version_conflict");
    expect(errorBody(500, "x", undefined, "r").error.code).toBe("internal_error");
    expect(readFileSync(join(__dirname, "../src/server/connect/views.ts"), "utf8")).not.toMatch(/\.stack/);
  });
});
