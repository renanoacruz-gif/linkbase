// Gera public/sw.js com uma versão única por build (permite atualização controlada).
import { readFileSync, writeFileSync } from "node:fs";
const version = `${JSON.parse(readFileSync("package.json", "utf8")).version}-${Date.now().toString(36)}`;
writeFileSync("public/sw.js", readFileSync("scripts/sw.template.js", "utf8").replaceAll("__VERSION__", version));
console.log("sw.js", version);
