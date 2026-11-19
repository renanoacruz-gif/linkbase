// Worker em processo (servidor Node/Docker). Em serverless, use /api/cron + o acionamento pelo próprio app.
import { ensureMigrated } from "./db";
import { processQueue, scheduleChecks } from "./pipeline";

declare global {
  // eslint-disable-next-line no-var
  var __lbWorker: boolean | undefined;
}

export function startWorker() {
  if (globalThis.__lbWorker) return;
  globalThis.__lbWorker = true;
  let ready = false;
  const boot = () => ensureMigrated().then(() => (ready = true)).catch((e) => console.error("[worker] migração", e.message));
  boot();
  setInterval(() => {
    if (!ready) return void boot();
    processQueue({ maxJobs: 10, budgetMs: 20000 }).catch((e) => console.error("[worker]", e.message));
  }, 4000).unref();
  setInterval(() => ready && scheduleChecks().catch((e) => console.error("[worker] checks", e.message)), 3600_000).unref();
  setTimeout(() => ready && scheduleChecks().catch(() => {}), 60_000).unref();
}
