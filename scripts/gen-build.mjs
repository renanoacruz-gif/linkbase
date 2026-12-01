// Registra de qual commit e quando o servidor foi construído (o Office mostra a versão em produção sem depender de token externo).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
let commit = process.env.COMMIT_REF || process.env.GITHUB_SHA || process.env.VERCEL_GIT_COMMIT_SHA || "";
// Deploy na Cloudflare: o wrangler não repassa env como build-arg; o workflow grava o commit neste arquivo, que entra no contexto do Docker.
if (!commit && existsSync(".build-commit")) commit = readFileSync(".build-commit", "utf8").trim();
if (!commit) try { commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
const info = { commit: /^[0-9a-f]{7,40}$/.test(commit) ? commit : null, builtAt: new Date().toISOString(), context: process.env.CONTEXT || process.env.VERCEL_ENV || null };
writeFileSync("src/server/build.gen.ts", `// Gerado por scripts/gen-build.mjs — não editar.\nexport const BUILD: { commit: string | null; builtAt: string; context: string | null } = ${JSON.stringify(info)};\n`);
// Produção (imagem do container) nunca deve sair sem commit: falha em vez de publicar "sem commit".
if (!info.commit && process.env.REQUIRE_COMMIT === "1") { console.error("gen-build: REQUIRE_COMMIT=1 mas o commit não foi informado."); process.exit(1); }
console.log("build", info.commit?.slice(0, 7) ?? "sem commit", info.context ?? "");
