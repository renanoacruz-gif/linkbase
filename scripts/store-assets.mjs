// Gera as imagens da Chrome Web Store em store/ a partir das capturas da suíte da extensão (tests/screenshots/ext-*.png).
// Uso: node scripts/store-assets.mjs   (rode antes: npx playwright test tests/extension.spec.ts, para atualizar as capturas)
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";

const OUT = "store";
mkdirSync(OUT, { recursive: true });
const img = (f) => "data:image/png;base64," + readFileSync(f).toString("base64");
const S = (n) => img(`tests/screenshots/${n}.png`);
const ICON = img("extension/icons/128.png");

const css = `
*{box-sizing:border-box;margin:0}
body{font-family:Inter,"Inter Display",system-ui,sans-serif;background:#0B0D0C;color:#F2F5F3;overflow:hidden;position:relative}
.glow{position:absolute;inset:0;background:radial-gradient(900px 500px at 85% -10%,rgba(198,255,0,.16),transparent 60%)}
.brand{display:flex;align-items:center;gap:12px;font-weight:600;font-size:20px;letter-spacing:-.01em}
.brand img{width:34px;height:34px;border-radius:8px}
h1{font-weight:650;letter-spacing:-.035em;line-height:1.04}
p{color:#A7AFAB;line-height:1.45}
.pill{display:inline-block;background:#C6FF00;color:#0B0D0C;font-weight:650;border-radius:999px;padding:6px 14px;font-size:15px}
.shot{border-radius:18px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.08);background:#F4F6F3}
.shot img{display:block}
.crop{overflow:hidden}
`;

// layout lateral: texto à esquerda, captura recortada à direita
const side = ({ tag, title, text, src, crop, scale, w = 1280, h = 800 }) => `<style>${css}
body{width:${w}px;height:${h}px}
.wrap{position:relative;display:flex;align-items:center;gap:64px;height:100%;padding:0 84px}
.txt{flex:1;min-width:0;display:grid;gap:22px}
h1{font-size:${h > 700 ? 54 : 44}px}
p{font-size:${h > 700 ? 22 : 19}px;max-width:460px}
.crop{width:${crop.w * scale}px;height:${crop.h * scale}px;border-radius:18px;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.1);background:#F4F6F3}
.crop img{width:${crop.iw * scale}px;margin:${-crop.y * scale}px 0 0 ${-crop.x * scale}px;display:block}
</style><div class="glow"></div><div class="wrap">
<div class="txt"><div class="brand"><img src="${ICON}">LinkBase</div><div><span class="pill">${tag}</span></div><h1>${title}</h1><p>${text}</p></div>
<div class="crop"><img src="${src}"></div></div>`;

// layout empilhado: título em cima, captura larga embaixo
const stacked = ({ tag, title, src, crop, scale }) => `<style>${css}
body{width:1280px;height:800px}
.wrap{position:relative;height:100%;padding:44px 140px 0;display:grid;gap:22px;align-content:start}
.top{display:flex;align-items:center;justify-content:space-between}
h1{font-size:42px}
.crop{width:${crop.w * scale}px;height:${crop.h * scale}px;border-radius:18px 18px 0 0;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.1)}
.crop img{width:${crop.iw * scale}px;margin:${-crop.y * scale}px 0 0 ${-crop.x * scale}px;display:block}
</style><div class="glow"></div><div class="wrap"><div class="top"><div class="brand"><img src="${ICON}">LinkBase</div><span class="pill">${tag}</span></div><h1>${title}</h1>
<div class="crop"><img src="${src}"></div></div>`;

const shots = [
  ["screenshot-1-salvar", side({ tag: "Um clique", title: "Salve a aba com o que você leu", text: "Texto legível, metadados, trecho selecionado, imagens e código. Lidos no seu navegador, só quando você pede.", src: S("ext-02-popup"), crop: { x: 0, y: 0, w: 380, h: 800, iw: 1280 }, scale: 0.88 })],
  ["screenshot-2-salvo", side({ tag: "Alt + Shift + L", title: "Salvo e organizado", text: "Salve direto, sem abrir janela, e abra a ficha quando quiser. Sem conexão, vai para uma fila e é enviado depois.", src: S("ext-03-salvo"), crop: { x: 0, y: 40, w: 380, h: 380, iw: 1280 }, scale: 1.5 })],
  ["screenshot-3-painel", side({ tag: "Painel lateral", title: "Busque sem sair da página", text: "Sua biblioteca ao lado da aba aberta. Encontre o que você já guardou e abra a ficha com um clique.", src: S("ext-06-painel"), crop: { x: 0, y: 0, w: 380, h: 560, iw: 380 }, scale: 1.2 })],
  ["screenshot-4-privacidade", side({ tag: "Você no controle", title: "Nada é lido sem você pedir", text: "Lista de sites que nunca são lidos, selo “já salvo” desligado por padrão e permissões pedidas só quando necessárias.", src: S("ext-05-opcoes"), crop: { x: 330, y: 318, w: 620, h: 380, iw: 1280 }, scale: 0.95 })],
  ["screenshot-5-ficha", stacked({ tag: "Ficha completa", title: "Tudo o que foi capturado, na sua biblioteca", src: S("ext-04-ficha"), crop: { x: 0, y: 0, w: 1280, h: 800, iw: 1280 }, scale: 0.78 })],
];

const small = `<style>${css}body{width:440px;height:280px}
.wrap{position:relative;height:100%;padding:34px;display:grid;align-content:space-between}
.big{width:60px;height:60px;border-radius:14px;box-shadow:0 8px 30px rgba(198,255,0,.25)}
h1{font-size:34px}
p{font-size:15px;margin-top:8px}
</style><div class="glow"></div><div class="wrap"><img class="big" src="${ICON}"><div><h1>Salve a aba.<br>Reencontre depois.</h1><p>Extensão do LinkBase para guardar e buscar o que você lê.</p></div></div>`;

const marquee = side({ tag: "Extensão do LinkBase", title: "Salve o que você lê. Reencontre quando precisar.", text: "Texto, trechos, imagens e código da página, lidos no seu navegador e guardados na sua biblioteca pessoal.", src: S("ext-02-popup"), crop: { x: 0, y: 0, w: 380, h: 500, iw: 1280 }, scale: 0.95, w: 1400, h: 560 });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const render = async (name, html, w, h) => {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><meta charset="utf-8">${html}`);
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}/${name}.png`, omitBackground: false });
  await page.close();
  console.log(name, `${w}x${h}`);
};
for (const [n, html] of shots) await render(n, html, 1280, 800);
await render("promo-pequeno-440x280", small, 440, 280);
await render("promo-marquee-1400x560", marquee, 1400, 560);
await browser.close();
