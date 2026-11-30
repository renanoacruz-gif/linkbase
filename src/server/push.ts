// Notificações push opcionais (Web Push / VAPID). Desativadas se as chaves não estiverem configuradas.
import { sql } from "./db";
import { isPushEndpoint } from "../lib/push-endpoint";

export const pushEnabled = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

export async function notifyUser(userId: string, payload: { title: string; body: string; url?: string }) {
  if (!pushEnabled()) return 0;
  const webpush = (await import("web-push")).default;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@localhost", process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  const subs = await sql`select id, endpoint, keys from push_subscriptions where user_id = ${userId}`;
  let sent = 0;
  for (const s of subs) {
    if (!isPushEndpoint(s.endpoint)) { // inscrição gravada antes da lista de serviços permitidos: nunca enviar para ela
      await sql`delete from push_subscriptions where id = ${s.id}`;
      continue;
    }
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload), { TTL: 3600 });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sql`delete from push_subscriptions where id = ${s.id}`;
    }
  }
  return sent;
}
