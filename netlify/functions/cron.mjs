// Agendador Netlify: dispara /api/cron (fila de análise + verificações de links).
export default async () => {
  const base = process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return new Response("cron não configurado", { status: 200 });
  try {
    const r = await fetch(`${base}/api/cron`, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(25000) });
    return new Response(`cron ${r.status}`);
  } catch (e) {
    return new Response(`cron ${e?.name || "erro"}`);
  }
};

export const config = { schedule: "0 */6 * * *" };
