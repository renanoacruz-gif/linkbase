import { Container, getContainer } from "@cloudflare/containers";

interface Env {
  LINKBASE: DurableObjectNamespace<LinkBase>;
  DATABASE_URL: string;
  APP_SECRET: string;
  CRON_SECRET: string;
  OWNER_EMAIL?: string;
  ALLOW_SIGNUP?: string;
  APP_URL?: string;
  DB_POOL_MAX?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  SUPPORT_EMAIL?: string;
  CONTROLLER_NAME?: string;
  CONTROLLER_DOC?: string;
  LB_CONNECT_ENABLED?: string;
  GITHUB_TOKEN?: string;
}

const OPTIONAL = [
  "OWNER_EMAIL", "ALLOW_SIGNUP", "APP_URL", "DB_POOL_MAX", "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "RESEND_API_KEY", "EMAIL_FROM", "SUPPORT_EMAIL", "CONTROLLER_NAME", "CONTROLLER_DOC", "GITHUB_TOKEN", "LB_CONNECT_ENABLED",
] as const;

export class LinkBase extends Container<Env> {
  defaultPort = 8080;
  requiredPorts = [8080];
  sleepAfter = "3h";
  enableInternet = true; // o app busca paginas externas, Neon e push
  pingEndpoint = "/api/health";

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
    const vars: Record<string, string> = {
      PORT: "8080",
      HOSTNAME: "0.0.0.0",
      INPROCESS_WORKER: "false", // container dorme a noite; o cron (4x/dia, 08:30-20:30 BRT) acorda e dispara /api/cron
      DATABASE_URL: env.DATABASE_URL,
      APP_SECRET: env.APP_SECRET,
      CRON_SECRET: env.CRON_SECRET,
    };
    for (const k of OPTIONAL) if (env[k]) vars[k] = env[k] as string;
    this.envVars = vars;
  }
}

const instance = (env: Env) => getContainer(env.LINKBASE, "app-8");

export default {
  async fetch(req: Request, env: Env) {
    const c = instance(env);
    await c.startAndWaitForPorts(8080, { portReadyTimeoutMS: 90_000 });
    return c.fetch(req);
  },

  async scheduled(_ev: ScheduledController, env: Env) {
    const c = instance(env);
    await c.startAndWaitForPorts(8080, { portReadyTimeoutMS: 90_000 });
    const r = await c.fetch(
      new Request("http://linkbase/api/cron", {
        headers: { authorization: `Bearer ${env.CRON_SECRET}` },
        signal: AbortSignal.timeout(25_000),
      }),
    );
    console.log("cron", r.status);
  },
} satisfies ExportedHandler<Env>;
