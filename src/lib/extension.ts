import manifest from "../../extension/manifest.json";

// Extensão do navegador (pasta extension/). A versão vem do manifest, para o aviso de atualização nunca divergir.
// ID em modo desenvolvedor: vem da chave pública fixa do manifest.
export const EXT_ID = "fhnpnjbdmlncldpjamnbnjobjjjanjck";
// ID atribuído pela Chrome Web Store (a loja ignora a "key"). Definir NEXT_PUBLIC_EXT_STORE_ID e NEXT_PUBLIC_EXT_STORE_URL após o 1º envio.
export const EXT_STORE_ID = process.env.NEXT_PUBLIC_EXT_STORE_ID || "";
export const EXT_STORE_URL = process.env.NEXT_PUBLIC_EXT_STORE_URL || "";
export const EXT_IDS = [EXT_ID, ...(EXT_STORE_ID && EXT_STORE_ID !== EXT_ID ? [EXT_STORE_ID] : [])];
export const EXT_VERSION: string = manifest.version;
export const EXT_ZIP = "/downloads/linkbase-extensao.zip";
