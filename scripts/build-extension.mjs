// Empacota extension/ em public/downloads/linkbase-extensao.zip (instalação em modo desenvolvedor).
// Uso: node scripts/build-extension.mjs [--test <origem>] [--out <pasta>]
//   --test http://localhost:3999  gera uma cópia descompactada que também aceita essa origem (testes e2e).
import { deflateRawSync } from "node:zlib";
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync, cpSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = "extension";
const args = process.argv.slice(2);
const testOrigin = args.includes("--test") ? args[args.indexOf("--test") + 1] : null;
// --store: pacote para a Chrome Web Store (manifest sem "key": a loja atribui o ID e rejeita o campo). Saída: store/linkbase-extensao-loja-<versão>.zip
const store = args.includes("--store");

// Códigos de categoria do app (número de chamada igual ao da ficha).
const codes = Object.fromEntries([...readFileSync("src/lib/taxonomy.ts", "utf8").matchAll(/\{ slug: "([^"]+)", label: "[^"]*", code: "([A-Z]+)"/g)].map((m) => [m[1], m[2]]));
writeFileSync(join(SRC, "codes.js"), `// Gerado por scripts/build-extension.mjs a partir de src/lib/taxonomy.ts.\nexport const CODES = ${JSON.stringify(codes)};\n`);

const files = [];
(function walk(dir) {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (!n.startsWith(".")) files.push(p);
  }
})(SRC);

if (testOrigin) {
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "scratch/extension-test";
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(SRC, out, { recursive: true });
  const m = JSON.parse(readFileSync(join(SRC, "manifest.json"), "utf8"));
  m.host_permissions.push(`${testOrigin}/*`, "<all_urls>");
  m.externally_connectable.matches.push(`${testOrigin}/*`);
  writeFileSync(join(out, "manifest.json"), JSON.stringify(m, null, 2));
  writeFileSync(join(out, "lib.js"), readFileSync(join(SRC, "lib.js"), "utf8").replace('"https://linkbaseapp.netlify.app"', JSON.stringify(testOrigin)));
  console.log("extensão de teste", out);
  process.exit(0);
}

const TABLE = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};

function storeManifest() {
  const m = JSON.parse(readFileSync(join(SRC, "manifest.json"), "utf8"));
  delete m.key;
  return Buffer.from(JSON.stringify(m, null, 2));
}

// Data fixa: o mesmo código gera o mesmo zip.
const DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (11 << 5) | 21;
const local = [], central = [];
let offset = 0;
for (const f of files) {
  // Arquivos na raiz: "Extrair tudo" do Windows já cria a pasta linkbase-extensao com o manifest dentro.
  const name = Buffer.from(relative(SRC, f).split("\\").join("/"));
  const raw = store && f === join(SRC, "manifest.json") ? storeManifest() : readFileSync(f);
  const data = deflateRawSync(raw, { level: 9 });
  const crc = crc32(raw);
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
  h.writeUInt16LE(DOS_TIME, 10); h.writeUInt16LE(DOS_DATE, 12); h.writeUInt32LE(crc, 14);
  h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
  local.push(h, name, data);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
  c.writeUInt16LE(DOS_TIME, 12); c.writeUInt16LE(DOS_DATE, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20);
  c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
  central.push(c, name);
  offset += h.length + name.length + data.length;
}
const cd = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...local, cd, end]);
if (store) {
  const v = JSON.parse(readFileSync(join(SRC, "manifest.json"), "utf8")).version;
  mkdirSync("store", { recursive: true });
  writeFileSync(`store/linkbase-extensao-loja-${v}.zip`, zip);
  console.log("pacote da loja", v, files.length, "arquivos,", Math.round(zip.length / 1024), "KB");
} else {
  mkdirSync("public/downloads", { recursive: true });
  writeFileSync("public/downloads/linkbase-extensao.zip", zip);
  console.log("extensão", files.length, "arquivos,", Math.round(zip.length / 1024), "KB");
}
