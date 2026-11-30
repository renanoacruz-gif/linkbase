// ZIP mínimo (método "store", sem compressão), sem dependência. Basta para entregar uma pasta de notas .md.
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const MAX_ENTRIES = 5000;
const MAX_TOTAL = 200_000_000;

/** Nome seguro dentro do zip: sem barra inicial, sem `..`, sem letra de unidade, separador `/`. */
export function safeZipPath(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter((s) => s && s !== "." && s !== "..");
  const clean = parts.map((s) => s.replace(/[\u0000-\u001f:*?"<>|]/g, "_"));
  return clean.join("/");
}

export function makeZip(files: { path: string; data: string | Uint8Array }[], when = new Date()): Uint8Array {
  if (files.length > MAX_ENTRIES) throw new Error(`zip: máximo de ${MAX_ENTRIES} arquivos.`);
  const enc = new TextEncoder();
  const date = Math.max(1980, when.getUTCFullYear());
  const dosTime = (when.getUTCHours() << 11) | (when.getUTCMinutes() << 5) | (when.getUTCSeconds() >> 1);
  const dosDate = ((date - 1980) << 9) | ((when.getUTCMonth() + 1) << 5) | when.getUTCDate();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let total = 0;
  const seen = new Set<string>();
  for (const f of files) {
    const path = safeZipPath(f.path);
    if (!path || seen.has(path)) throw new Error(`zip: caminho inválido ou repetido: ${f.path}`);
    seen.add(path);
    const name = enc.encode(path);
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    total += data.length;
    if (total > MAX_TOTAL) throw new Error("zip: conteúdo grande demais.");
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nomes em UTF-8
    local.setUint16(8, 0, true); // store
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, seen.size, true);
  end.setUint16(10, seen.size, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}
