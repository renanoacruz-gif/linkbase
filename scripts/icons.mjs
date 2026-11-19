// Gera ícones PNG a partir do SVG da marca (requer sharp: npm i -D sharp).
import sharp from "sharp";
import { writeFileSync, mkdirSync } from "node:fs";
const mark = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${pad ? 0 : 112}" fill="#070708"/>
  <g transform="translate(${pad ? 96 : 56} ${pad ? 96 : 56}) scale(${pad ? 0.625 : 0.78125})">
    <rect x="0" y="0" width="512" height="512" rx="120" fill="#141617" stroke="#2B302D" stroke-width="10"/>
    <rect x="112" y="132" width="288" height="52" rx="26" fill="#3A403D"/>
    <rect x="112" y="230" width="288" height="52" rx="26" fill="#5E6663"/>
    <rect x="112" y="328" width="176" height="52" rx="26" fill="#C6FF00"/>
  </g></svg>`;
mkdirSync("public/icons", { recursive: true });
writeFileSync("public/icons/favicon.svg", mark(false));
const out = [["icon-192.png", 192, false], ["icon-512.png", 512, false], ["maskable-512.png", 512, true], ["apple-touch-icon.png", 180, true]];
for (const [name, size, pad] of out) await sharp(Buffer.from(mark(pad))).resize(size, size).png().toFile(`public/icons/${name}`);
console.log("ícones gerados");
