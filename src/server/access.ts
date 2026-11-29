import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { ApiError } from "./http";
import { sha, type User } from "./auth";

export const newToken = () => randomBytes(32).toString("base64url");
export { sha };

export const ownerEmails = () => (process.env.OWNER_EMAIL || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);

// Administrador: e-mails em OWNER_EMAIL; sem OWNER_EMAIL, a primeira conta criada.
export async function isAdmin(u: User): Promise<boolean> {
  const o = ownerEmails();
  if (o.length) return o.includes(u.email.toLowerCase());
  const [first] = await sql`select id from users order by created_at asc limit 1`;
  return first?.id === u.id;
}
export async function requireAdmin(u: User) {
  if (!(await isAdmin(u))) throw new ApiError(403, "Somente o administrador pode fazer isso.");
}

export const emailEnabled = () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
// Cadastro aberto + e-mail configurado: conta nova só entra depois de confirmar o e-mail.
export const signupNeedsVerification = () => process.env.ALLOW_SIGNUP === "true" && emailEnabled();

// E-mail opcional (Resend). Sem RESEND_API_KEY/EMAIL_FROM, a redefinição é feita por link gerado pelo administrador.
export async function sendEmail(to: string, subject: string, html: string, text?: string) {
  const r = await fetch(`${process.env.RESEND_API_BASE || "https://api.resend.com"}/emails`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html, ...(text ? { text } : {}) }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`E-mail não enviado (${r.status}).`);
}
