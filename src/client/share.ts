import { toast } from "./api";

/** Abre a folha de compartilhar do sistema (HIG › Activity views). Sem suporte no navegador, copia o texto. */
export async function compartilhar(data: { title?: string; text?: string; url?: string }) {
  if (typeof navigator !== "undefined" && navigator.share) {
    try { await navigator.share(data); } catch (e) { if ((e as Error).name !== "AbortError") toast("Não consegui abrir o compartilhar.", { error: true }); }
    return;
  }
  const t = [data.title, data.text, data.url].filter(Boolean).join("\n");
  try { await navigator.clipboard.writeText(t); toast("Copiado. É só colar onde quiser compartilhar."); }
  catch { toast("Não consegui copiar.", { error: true }); }
}
