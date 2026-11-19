import { after } from "next/server";
import { dispatch } from "@/server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const deferred: (() => Promise<unknown>)[] = [];
  const res = await dispatch(req, path, (fn) => deferred.push(fn));
  if (deferred.length)
    after(async () => {
      for (const fn of deferred) await fn().catch((e) => console.error("[after]", e));
    });
  return res;
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
