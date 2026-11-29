// WhatsApp: normaliza para E.164 ("+5541999998888"). Sem dependências: usado no servidor e no navegador.
// Sem "+", o número é brasileiro: DDD + celular de 9 dígitos (com ou sem 55 na frente). Com "+", vale qualquer país (8 a 15 dígitos).
export function normalizeWhatsapp(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  const d = s.replace(/\D/g, "");
  if (!d) return null;
  if (s.startsWith("+")) return d.length >= 8 && d.length <= 15 && d[0] !== "0" ? `+${d}` : null;
  const nat = d.length >= 12 && d.startsWith("55") ? d.slice(2) : d.replace(/^0+/, "");
  return /^[1-9][1-9]9\d{8}$/.test(nat) ? `+55${nat}` : null;
}
// Endereço do chat (wa.me): só dígitos, sem "+".
export const waLink = (e164: string, text: string) => `https://wa.me/${e164.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
